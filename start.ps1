param(
    [int]$Port = 8765
)

$ErrorActionPreference = "Stop"

# Enable TLS 1.2 for HTTPS API & web-search calls in Windows PowerShell 5.1 (.NET Framework 4.x)
try {
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.ServicePointManager]::SecurityProtocol -bor [System.Net.SecurityProtocolType]::Tls12
} catch {
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
}

# Load native .NET assemblies for zero-dependency archive parsing & large JSON handling
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.Web.Extensions

$RootDir = [System.IO.Path]::GetFullPath($PSScriptRoot)
$Prefix = "http://127.0.0.1:$Port/"
$ServerVersion = "1.6"
$MaxParseNovelBodyBytes = 60 * 1024 * 1024

$MimeTypes = @{
    ".html"     = "text/html; charset=utf-8"
    ".htm"      = "text/html; charset=utf-8"
    ".css"      = "text/css; charset=utf-8"
    ".js"       = "application/javascript; charset=utf-8"
    ".mjs"      = "application/javascript; charset=utf-8"
    ".json"     = "application/json; charset=utf-8"
    ".towersim" = "application/json; charset=utf-8"
    ".svg"      = "image/svg+xml; charset=utf-8"
    ".png"      = "image/png"
    ".jpg"      = "image/jpeg"
    ".jpeg"     = "image/jpeg"
    ".gif"      = "image/gif"
    ".webp"     = "image/webp"
    ".ico"      = "image/x-icon"
    ".woff2"    = "font/woff2"
    ".txt"      = "text/plain; charset=utf-8"
    ".md"       = "text/markdown; charset=utf-8"
}

function Add-CorsHeaders {
    param([System.Net.HttpListenerResponse]$Response)
    $Response.Headers["Access-Control-Allow-Origin"] = "*"
    $Response.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    $Response.Headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
}

function Send-TextResponse {
    param(
        [System.Net.HttpListenerResponse]$Response,
        [int]$StatusCode,
        [string]$ContentType,
        [string]$Body
    )
    $Response.StatusCode = $StatusCode
    $Response.ContentType = $ContentType
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Body)
    $Response.ContentLength64 = $bytes.Length
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
    $Response.OutputStream.Close()
}

function New-LargeJsonSerializer {
    $ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
    $ser.MaxJsonLength = [int]::MaxValue
    $ser.RecursionLimit = 64
    return $ser
}

function Read-RequestBodyStringWithLimit {
    param(
        [System.Net.HttpListenerRequest]$Request,
        [int64]$MaxBytes
    )
    if ($Request.ContentLength64 -gt $MaxBytes) {
        return @{ TooLarge = $true; Body = "" }
    }

    $ms = New-Object System.IO.MemoryStream
    try {
        $buffer = New-Object byte[] 65536
        [int64]$total = 0
        while ($true) {
            $read = $Request.InputStream.Read($buffer, 0, $buffer.Length)
            if ($read -le 0) { break }
            $total += $read
            if ($total -gt $MaxBytes) {
                return @{ TooLarge = $true; Body = "" }
            }
            $ms.Write($buffer, 0, $read)
        }
        $body = [System.Text.Encoding]::UTF8.GetString($ms.ToArray())
        return @{ TooLarge = $false; Body = $body }
    } finally {
        $ms.Dispose()
    }
}

function Resolve-ChatCompletionsUrl {
    param([string]$BaseUrl)
    $clean = $BaseUrl.Trim().TrimEnd("/")
    if ($clean -match "(?i)/chat/completions$") {
        return $clean
    }
    return "$clean/chat/completions"
}

function Resolve-ModelsUrl {
    param([string]$BaseUrl)
    $clean = $BaseUrl.Trim().TrimEnd("/")
    if ([string]::IsNullOrWhiteSpace($clean)) { return "" }
    if ($clean -match "(?i)/models$") {
        return $clean
    }
    if ($clean -match "(?i)/chat/completions$") {
        $clean = [System.Text.RegularExpressions.Regex]::Replace($clean, "(?i)/chat/completions$", "")
    }
    return "$clean/models"
}

function Clean-HtmlText {
    param([string]$InputText)
    if ([string]::IsNullOrWhiteSpace($InputText)) { return "" }
    $noScripts = [System.Text.RegularExpressions.Regex]::Replace($InputText, "(?is)<(script|style)[^>]*>.*?</\1>", " ")
    $noTags = [System.Text.RegularExpressions.Regex]::Replace($noScripts, "<[^>]+>", " ")
    $decoded = [System.Net.WebUtility]::HtmlDecode($noTags)
    $collapsed = [System.Text.RegularExpressions.Regex]::Replace($decoded, "\s+", " ").Trim()
    return $collapsed
}

function Clean-HtmlToParagraphs {
    param([string]$HtmlText)
    if ([string]::IsNullOrWhiteSpace($HtmlText)) { return "" }
    $s = [System.Text.RegularExpressions.Regex]::Replace($HtmlText, "(?s)<!--.*?-->", "")
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, "(?is)<(script|style|head|noscript|svg)[^>]*>.*?</\1>", "")
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, "(?i)<br\s*/?>", "`n")
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, "(?i)</(p|div|h[1-6]|li|tr|blockquote|section|article|pre|dd|dt)>", "`n")
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, "(?i)<hr\s*/?>", "`n---`n")
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, "<[^>]+>", "")
    $s = [System.Net.WebUtility]::HtmlDecode($s)
    $s = $s.Replace("`r`n", "`n").Replace("`r", "`n")
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, "[ \t\u00A0]+", " ")
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, " *\n *", "`n")
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, "\n{3,}", "`n`n")
    return $s.Trim()
}

function Decode-BytesAutoEncoding {
    param([byte[]]$Bytes)
    if ($null -eq $Bytes -or $Bytes.Length -eq 0) {
        return @{ Text = ""; Encoding = "UTF-8" }
    }

    # BOM detection
    if ($Bytes.Length -ge 3 -and $Bytes[0] -eq 0xEF -and $Bytes[1] -eq 0xBB -and $Bytes[2] -eq 0xBF) {
        $text = [System.Text.Encoding]::UTF8.GetString($Bytes, 3, $Bytes.Length - 3)
        return @{ Text = $text; Encoding = "UTF-8-BOM" }
    }
    if ($Bytes.Length -ge 2 -and $Bytes[0] -eq 0xFF -and $Bytes[1] -eq 0xFE) {
        $text = [System.Text.Encoding]::Unicode.GetString($Bytes, 2, $Bytes.Length - 2)
        return @{ Text = $text; Encoding = "UTF-16LE" }
    }
    if ($Bytes.Length -ge 2 -and $Bytes[0] -eq 0xFE -and $Bytes[1] -eq 0xFF) {
        $text = [System.Text.Encoding]::BigEndianUnicode.GetString($Bytes, 2, $Bytes.Length - 2)
        return @{ Text = $text; Encoding = "UTF-16BE" }
    }

    # Strict UTF-8 check first (throwOnInvalidBytes = $true)
    try {
        $strictUtf8 = New-Object System.Text.UTF8Encoding($false, $true)
        $text = $strictUtf8.GetString($Bytes)
        return @{ Text = $text; Encoding = "UTF-8" }
    } catch {
        # Fallback to GB18030 (54936) - superset of GBK and GB2312
        try {
            $gb18030 = [System.Text.Encoding]::GetEncoding(54936)
            $text = $gb18030.GetString($Bytes)
            return @{ Text = $text; Encoding = "GB18030" }
        } catch {
            $utf8Lossy = [System.Text.Encoding]::UTF8.GetString($Bytes)
            return @{ Text = $utf8Lossy; Encoding = "UTF-8" }
        }
    }
}

function Read-ZipEntryBytes {
    param([System.IO.Compression.ZipArchiveEntry]$Entry)
    $entryStream = $Entry.Open()
    try {
        $ms = New-Object System.IO.MemoryStream
        try {
            $entryStream.CopyTo($ms)
            return $ms.ToArray()
        } finally {
            $ms.Dispose()
        }
    } finally {
        $entryStream.Dispose()
    }
}

function Load-XmlDocumentSafe {
    param([string]$XmlContent)
    $settings = New-Object System.Xml.XmlReaderSettings
    $settings.DtdProcessing = [System.Xml.DtdProcessing]::Ignore
    $settings.XmlResolver = $null
    $sr = New-Object System.IO.StringReader($XmlContent)
    $xr = [System.Xml.XmlReader]::Create($sr, $settings)
    try {
        $doc = New-Object System.Xml.XmlDocument
        $doc.XmlResolver = $null
        $doc.Load($xr)
        return $doc
    } finally {
        $xr.Dispose()
        $sr.Dispose()
    }
}

function Resolve-RelativeZipPath {
    param(
        [string]$BaseDir,
        [string]$RelativeHref
    )
    $href = $RelativeHref
    $hashIdx = $href.IndexOf("#")
    if ($hashIdx -ge 0) { $href = $href.Substring(0, $hashIdx) }
    $qIdx = $href.IndexOf("?")
    if ($qIdx -ge 0) { $href = $href.Substring(0, $qIdx) }
    try {
        $href = [System.Uri]::UnescapeDataString($href)
    } catch {
        # Keep raw href if malformed percent-encoding
    }
    $href = $href.Replace("\", "/")
    $combined = if ([string]::IsNullOrWhiteSpace($BaseDir)) { $href } else { "$BaseDir/$href" }
    $parts = $combined -split "/"
    $stack = New-Object System.Collections.Generic.List[string]
    foreach ($p in $parts) {
        if ([string]::IsNullOrEmpty($p) -or $p -eq ".") { continue }
        if ($p -eq "..") {
            if ($stack.Count -gt 0) { $stack.RemoveAt($stack.Count - 1) }
        } else {
            $stack.Add($p)
        }
    }
    return ($stack -join "/")
}

function Parse-EpubBytes {
    param(
        [byte[]]$Bytes,
        [System.Collections.ArrayList]$Warnings
    )
    $ms = New-Object System.IO.MemoryStream(, $Bytes)
    $archive = New-Object System.IO.Compression.ZipArchive($ms, [System.IO.Compression.ZipArchiveMode]::Read, $false)
    try {
        $entryMap = @{}
        foreach ($entry in $archive.Entries) {
            if ([string]::IsNullOrEmpty($entry.Name)) { continue }
            $norm = $entry.FullName.Replace("\", "/").TrimStart("/")
            $entryMap[$norm.ToLowerInvariant()] = $entry
        }

        $orderedEntries = New-Object System.Collections.ArrayList
        $spineResolved = $false

        # Step 1: Locate OPF via META-INF/container.xml
        $containerKey = "meta-inf/container.xml"
        if ($entryMap.ContainsKey($containerKey)) {
            try {
                $containerDec = Decode-BytesAutoEncoding -Bytes (Read-ZipEntryBytes -Entry $entryMap[$containerKey])
                $containerXml = Load-XmlDocumentSafe -XmlContent $containerDec.Text
                $rootfileNode = $containerXml.SelectSingleNode("//*[local-name()='rootfile' and @full-path]")
                if ($null -ne $rootfileNode) {
                    $opfPath = ([string]$rootfileNode.GetAttribute("full-path")).Replace("\", "/").TrimStart("/")
                    $opfKey = $opfPath.ToLowerInvariant()
                    if ($entryMap.ContainsKey($opfKey)) {
                        $opfDir = ""
                        $lastSlash = $opfPath.LastIndexOf("/")
                        if ($lastSlash -gt 0) { $opfDir = $opfPath.Substring(0, $lastSlash) }

                        $opfDec = Decode-BytesAutoEncoding -Bytes (Read-ZipEntryBytes -Entry $entryMap[$opfKey])
                        $opfXml = Load-XmlDocumentSafe -XmlContent $opfDec.Text

                        $manifest = @{}
                        $itemNodes = $opfXml.SelectNodes("//*[local-name()='manifest']/*[local-name()='item']")
                        foreach ($item in $itemNodes) {
                            $id = [string]$item.GetAttribute("id")
                            $href = [string]$item.GetAttribute("href")
                            if (-not [string]::IsNullOrWhiteSpace($id) -and -not [string]::IsNullOrWhiteSpace($href)) {
                                $manifest[$id] = Resolve-RelativeZipPath -BaseDir $opfDir -RelativeHref $href
                            }
                        }

                        $itemrefs = $opfXml.SelectNodes("//*[local-name()='spine']/*[local-name()='itemref']")
                        $addedKeys = New-Object System.Collections.Generic.HashSet[string]
                        foreach ($ref in $itemrefs) {
                            $idref = [string]$ref.GetAttribute("idref")
                            if ($manifest.ContainsKey($idref)) {
                                $targetPath = $manifest[$idref]
                                $targetKey = $targetPath.ToLowerInvariant()
                                if ($targetKey -match "\.(xhtml|html|htm)$" -and $entryMap.ContainsKey($targetKey)) {
                                    if ($addedKeys.Add($targetKey)) {
                                        [void]$orderedEntries.Add($entryMap[$targetKey])
                                    }
                                }
                            }
                        }

                        if ($orderedEntries.Count -gt 0) {
                            $spineResolved = $true
                        }
                    }
                }
            } catch {
                [void]$Warnings.Add("EPUB spine 解析失败，已回退为按文件路径顺序读取：$($_.Exception.Message)")
            }
        }

        # Step 2: Fallback to all xhtml/html/htm entries sorted by path
        if (-not $spineResolved) {
            if ($Warnings.Count -eq 0) {
                [void]$Warnings.Add("未找到有效的 EPUB spine 清单，已按文件路径顺序读取全部网页章节。")
            }
            $fallbackList = $archive.Entries |
                Where-Object {
                    -not [string]::IsNullOrEmpty($_.Name) -and
                    -not ($_.FullName -match "(?i)^__MACOSX/") -and
                    ($_.FullName -match "(?i)\.(xhtml|html|htm)$")
                } |
                Sort-Object { $_.FullName.ToLowerInvariant() }
            foreach ($e in $fallbackList) {
                [void]$orderedEntries.Add($e)
            }
        }

        $chapters = New-Object System.Collections.ArrayList
        $encodingsUsed = New-Object System.Collections.Generic.HashSet[string]
        foreach ($entry in $orderedEntries) {
            $rawBytes = Read-ZipEntryBytes -Entry $entry
            $dec = Decode-BytesAutoEncoding -Bytes $rawBytes
            $clean = Clean-HtmlToParagraphs -HtmlText $dec.Text
            if (-not [string]::IsNullOrWhiteSpace($clean)) {
                [void]$chapters.Add($clean)
                [void]$encodingsUsed.Add($dec.Encoding)
            }
        }

        $encLabel = if ($encodingsUsed.Count -gt 0) { ($encodingsUsed | Sort-Object) -join "/" } else { "UTF-8" }
        return @{
            Text         = ($chapters.ToArray() -join "`n`n")
            Encoding     = $encLabel
            ChapterCount = $chapters.Count
        }
    } finally {
        $archive.Dispose()
        $ms.Dispose()
    }
}

function Extract-DocxParagraphText {
    param([System.Xml.XmlNode]$Node)
    $sb = New-Object System.Text.StringBuilder
    foreach ($child in $Node.ChildNodes) {
        if ($child.NodeType -ne [System.Xml.XmlNodeType]::Element) { continue }
        $ln = $child.LocalName
        if ($ln -eq "t" -or $ln -eq "delText") {
            [void]$sb.Append($child.InnerText)
        } elseif ($ln -eq "tab") {
            [void]$sb.Append("`t")
        } elseif ($ln -eq "br" -or $ln -eq "cr") {
            [void]$sb.Append("`n")
        } elseif ($ln -ne "rPr" -and $ln -ne "pPr" -and $child.HasChildNodes) {
            [void]$sb.Append((Extract-DocxParagraphText -Node $child))
        }
    }
    return $sb.ToString()
}

function Parse-DocxBytes {
    param(
        [byte[]]$Bytes,
        [System.Collections.ArrayList]$Warnings
    )
    $ms = New-Object System.IO.MemoryStream(, $Bytes)
    $archive = New-Object System.IO.Compression.ZipArchive($ms, [System.IO.Compression.ZipArchiveMode]::Read, $false)
    try {
        $docEntry = $null
        foreach ($entry in $archive.Entries) {
            $norm = $entry.FullName.Replace("\", "/").TrimStart("/")
            if ($norm.Equals("word/document.xml", [System.StringComparison]::OrdinalIgnoreCase)) {
                $docEntry = $entry
                break
            }
        }
        if ($null -eq $docEntry) {
            throw "DOCX 压缩包中未找到 word/document.xml。"
        }

        $rawBytes = Read-ZipEntryBytes -Entry $docEntry
        $dec = Decode-BytesAutoEncoding -Bytes $rawBytes
        $xmlDoc = Load-XmlDocumentSafe -XmlContent $dec.Text

        $pNodes = $xmlDoc.SelectNodes("//*[local-name()='body']//*[local-name()='p']")
        if ($null -eq $pNodes -or $pNodes.Count -eq 0) {
            $pNodes = $xmlDoc.SelectNodes("//*[local-name()='p']")
        }

        $paragraphs = New-Object System.Collections.ArrayList
        $headingCount = 0
        foreach ($p in $pNodes) {
            $pText = (Extract-DocxParagraphText -Node $p).TrimEnd("`r", "`n")
            if (-not [string]::IsNullOrWhiteSpace($pText)) {
                [void]$paragraphs.Add($pText)
                $pStyle = $p.SelectSingleNode("./*[local-name()='pPr']/*[local-name()='pStyle']")
                if ($null -ne $pStyle) {
                    $styleVal = [string]$pStyle.GetAttribute("val")
                    if ([string]::IsNullOrEmpty($styleVal)) {
                        $styleVal = [string]$pStyle.GetAttribute("w:val")
                    }
                    if ($styleVal -match "(?i)heading|title") { $headingCount++ }
                }
            }
        }

        $chapterCount = if ($headingCount -gt 0) { $headingCount } elseif ($paragraphs.Count -gt 0) { 1 } else { 0 }
        return @{
            Text         = ($paragraphs.ToArray() -join "`n`n")
            Encoding     = $dec.Encoding
            ChapterCount = $chapterCount
        }
    } finally {
        $archive.Dispose()
        $ms.Dispose()
    }
}

function Parse-ZipBytes {
    param(
        [byte[]]$Bytes,
        [System.Collections.ArrayList]$Warnings
    )
    $ms = New-Object System.IO.MemoryStream(, $Bytes)
    $archive = New-Object System.IO.Compression.ZipArchive($ms, [System.IO.Compression.ZipArchiveMode]::Read, $false)
    try {
        $supportedExts = @(".txt", ".md", ".markdown", ".html", ".htm", ".json")
        $entries = $archive.Entries |
            Where-Object {
                if ([string]::IsNullOrEmpty($_.Name)) { return $false }
                $norm = $_.FullName.Replace("\", "/").TrimStart("/")
                if ($norm -match "(?i)^__MACOSX/" -or $norm -match "(?i)/__MACOSX/") { return $false }
                $ext = [System.IO.Path]::GetExtension($norm).ToLowerInvariant()
                return ($supportedExts -contains $ext)
            } |
            Sort-Object { $_.FullName.ToLowerInvariant() }

        $sections = New-Object System.Collections.ArrayList
        $encodingsUsed = New-Object System.Collections.Generic.HashSet[string]
        $skipped = 0
        foreach ($entry in $entries) {
            try {
                $rawBytes = Read-ZipEntryBytes -Entry $entry
                $dec = Decode-BytesAutoEncoding -Bytes $rawBytes
                $ext = [System.IO.Path]::GetExtension($entry.Name).ToLowerInvariant()
                $content = if ($ext -eq ".html" -or $ext -eq ".htm") {
                    Clean-HtmlToParagraphs -HtmlText $dec.Text
                } else {
                    $dec.Text.Replace("`r`n", "`n").Replace("`r", "`n").Trim()
                }
                if (-not [string]::IsNullOrWhiteSpace($content)) {
                    [void]$encodingsUsed.Add($dec.Encoding)
                    if (@($entries).Count -gt 1) {
                        [void]$sections.Add("=== $($entry.Name) ===`n`n$content")
                    } else {
                        [void]$sections.Add($content)
                    }
                }
            } catch {
                $skipped++
                [void]$Warnings.Add("跳过无法读取的压缩条目：$($entry.FullName)")
            }
        }

        if ($sections.Count -eq 0) {
            [void]$Warnings.Add("ZIP 压缩包内未发现可解析的 .txt/.md/.html/.json 文本文件。")
        } elseif ($skipped -gt 0) {
            [void]$Warnings.Add("共跳过 $skipped 个异常条目。")
        }

        $encLabel = if ($encodingsUsed.Count -gt 0) { ($encodingsUsed | Sort-Object) -join "/" } else { "UTF-8" }
        return @{
            Text         = ($sections.ToArray() -join "`n`n")
            Encoding     = $encLabel
            ChapterCount = $sections.Count
        }
    } finally {
        $archive.Dispose()
        $ms.Dispose()
    }
}

function Strip-RtfDestinationGroups {
    param([string]$Rtf)
    $skipDestinations = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    @(
        "fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "objdata",
        "header", "headerl", "headerr", "headerf", "footer", "footerl", "footerr", "footerf",
        "footnote", "xmlnstbl", "rsidtbl", "mmathPr", "generator", "operator",
        "author", "title", "subject", "company", "keywords", "comment",
        "themedata", "colorschememapping", "latentstyles", "datastore",
        "listtable", "listoverridetable", "revtbl", "pntext", "pnseclvl", "datafield", "blipuid"
    ) | ForEach-Object { [void]$skipDestinations.Add($_) }

    $len = $Rtf.Length
    $sb = New-Object System.Text.StringBuilder($len)
    $braceChars = [char[]]@("{", "}")
    $pos = 0
    $skipDepth = -1
    $depth = 0

    while ($pos -lt $len) {
        $nextIdx = $Rtf.IndexOfAny($braceChars, $pos)
        if ($nextIdx -lt 0) {
            if ($skipDepth -lt 0) {
                [void]$sb.Append($Rtf.Substring($pos))
            }
            break
        }

        # Check if brace is escaped (odd number of preceding backslashes)
        $bsCount = 0
        $k = $nextIdx - 1
        while ($k -ge $pos -and $Rtf[$k] -eq [char]'\') {
            $bsCount++
            $k--
        }

        if ($bsCount % 2 -eq 1) {
            if ($skipDepth -lt 0) {
                [void]$sb.Append($Rtf, $pos, ($nextIdx - $pos) + 1)
            }
            $pos = $nextIdx + 1
            continue
        }

        if ($skipDepth -lt 0) {
            [void]$sb.Append($Rtf, $pos, $nextIdx - $pos)
        }

        $ch = $Rtf[$nextIdx]
        if ($ch -eq [char]'{') {
            $depth++
            if ($skipDepth -lt 0) {
                $peekLen = [Math]::Min(32, $len - ($nextIdx + 1))
                $peek = if ($peekLen -gt 0) { $Rtf.Substring($nextIdx + 1, $peekLen) } else { "" }
                $shouldSkip = $false
                if ($peek -match "^\\\*") {
                    $shouldSkip = $true
                } elseif ($peek -match "^\\([a-zA-Z]+)") {
                    $ctrlWord = $Matches[1]
                    if ($skipDestinations.Contains($ctrlWord)) {
                        $shouldSkip = $true
                    }
                }
                if ($shouldSkip) {
                    $skipDepth = $depth
                } else {
                    [void]$sb.Append("{")
                }
            }
        } else {
            if ($skipDepth -ge 0 -and $depth -eq $skipDepth) {
                $skipDepth = -1
            } elseif ($skipDepth -lt 0) {
                [void]$sb.Append("}")
            }
            if ($depth -gt 0) { $depth-- }
        }
        $pos = $nextIdx + 1
    }

    return $sb.ToString()
}

function Parse-RtfBytes {
    param(
        [byte[]]$Bytes,
        [System.Collections.ArrayList]$Warnings
    )
    if ($null -eq $Bytes -or $Bytes.Length -eq 0) {
        return @{ Text = ""; Encoding = "RTF"; ChapterCount = 0 }
    }

    # Map raw bytes 1:1 with ISO-8859-1 so we don't corrupt hex or DBCS bytes
    $latin1 = [System.Text.Encoding]::GetEncoding(28591)
    $rtf = $latin1.GetString($Bytes)

    # Detect declared ANSI codepage if present
    $ansiCodePage = 54936
    $encLabel = "RTF/GB18030"
    if ($rtf -match "\\ansicpg(\d+)") {
        $cpNum = [int]$Matches[1]
        if ($cpNum -eq 936 -or $cpNum -eq 54936) {
            $ansiCodePage = 54936
            $encLabel = "RTF/GB18030"
        } elseif ($cpNum -eq 950) {
            $ansiCodePage = 950
            $encLabel = "RTF/Big5"
        } elseif ($cpNum -eq 1252) {
            $ansiCodePage = 1252
            $encLabel = "RTF/Windows-1252"
        } elseif ($cpNum -eq 65001) {
            $ansiCodePage = 65001
            $encLabel = "RTF/UTF-8"
        } else {
            $ansiCodePage = $cpNum
            $encLabel = "RTF/CP$cpNum"
        }
    }

    $ansiEnc = $null
    try {
        $ansiEnc = [System.Text.Encoding]::GetEncoding($ansiCodePage)
    } catch {
        $ansiEnc = [System.Text.Encoding]::GetEncoding(54936)
        $encLabel = "RTF/GB18030"
    }
    $win1252 = [System.Text.Encoding]::GetEncoding(1252)

    # Strip non-text control groups ({\fonttbl...}, {\colortbl...}, {\info...}, etc.)
    $s = Strip-RtfDestinationGroups -Rtf $rtf

    # Protect escaped literals with private-use sentinels
    $bsSentinel = [string][char]0xE000
    $lbSentinel = [string][char]0xE001
    $rbSentinel = [string][char]0xE002
    $s = $s.Replace("\\", $bsSentinel)
    $s = $s.Replace("\{", $lbSentinel)
    $s = $s.Replace("\}", $rbSentinel)

    # Normalize line endings & treat backslash+newline as RTF paragraph break BEFORE stripping raw CR/LF
    $s = $s.Replace("`r`n", "`n").Replace("`r", "`n")
    $s = $s.Replace("\`n", [string][char]0xE003)
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, "`n+", "")

    # Structural breaks & whitespace control symbols
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, "\\(par|line|sect|page)(?![a-zA-Z]) ?", "`n")
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, "\\tab(?![a-zA-Z]) ?", "`t")
    $s = $s.Replace("\~", " ").Replace("\-", "").Replace("\_", "-")
    $s = $s.Replace([string][char]0xE003, "`n")

    # Decode Unicode escapes \uN? (supporting signed 16-bit negative values + 65536)
    $s = [System.Text.RegularExpressions.Regex]::Replace(
        $s,
        "\\u(-?\d+)(?: |\\'[0-9a-fA-F]{2}|[^\\\r\n])?",
        {
            param($m)
            $code = [int]$m.Groups[1].Value
            if ($code -lt 0) { $code += 65536 }
            if ($code -ge 0 -and $code -le 0xFFFF) {
                return [string][char]$code
            }
            return ""
        }
    )

    # Decode consecutive \'XX hex byte runs using GB18030/detected codepage (fallback Windows-1252)
    $s = [System.Text.RegularExpressions.Regex]::Replace(
        $s,
        "(?:\\'[0-9a-fA-F]{2})+",
        {
            param($m)
            $hexMatches = [System.Text.RegularExpressions.Regex]::Matches($m.Value, "[0-9a-fA-F]{2}")
            $rawRun = New-Object byte[] $hexMatches.Count
            for ($i = 0; $i -lt $hexMatches.Count; $i++) {
                $rawRun[$i] = [System.Convert]::ToByte($hexMatches[$i].Value, 16)
            }
            try {
                $decoded = $ansiEnc.GetString($rawRun)
                if ($decoded.Contains([char]0xFFFD) -and $ansiCodePage -ne 1252) {
                    return $win1252.GetString($rawRun)
                }
                return $decoded
            } catch {
                return $win1252.GetString($rawRun)
            }
        }
    )

    # Strip remaining control words & braces
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, "\\[a-zA-Z]+-?\d* ?", "")
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, "\\[^a-zA-Z]", "")
    $s = $s.Replace("{", "").Replace("}", "")

    # Restore escaped literal characters
    $s = $s.Replace($bsSentinel, "\").Replace($lbSentinel, "{").Replace($rbSentinel, "}")

    # Normalize spacing
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, "[ \t]+\n", "`n")
    $s = [System.Text.RegularExpressions.Regex]::Replace($s, "\n{3,}", "`n`n")
    $s = $s.Trim()

    return @{
        Text         = $s
        Encoding     = $encLabel
        ChapterCount = if ([string]::IsNullOrWhiteSpace($s)) { 0 } else { 1 }
    }
}

function Invoke-HttpGetText {
    param(
        [string]$Url,
        [int]$TimeoutMs = 8000,
        [string]$Accept = "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
        [string]$CustomUserAgent = ""
    )
    $httpReq = [System.Net.HttpWebRequest]::Create($Url)
    $httpReq.Method = "GET"
    $httpReq.Timeout = $TimeoutMs
    $httpReq.ReadWriteTimeout = $TimeoutMs
    $httpReq.AllowAutoRedirect = $true
    $httpReq.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate
    if (-not [string]::IsNullOrWhiteSpace($CustomUserAgent)) {
        $httpReq.UserAgent = $CustomUserAgent
    } else {
        $httpReq.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    }
    $httpReq.Accept = $Accept
    $httpReq.Headers.Add("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")

    $httpResp = $httpReq.GetResponse()
    try {
        $respStream = $httpResp.GetResponseStream()
        $reader = New-Object System.IO.StreamReader($respStream, [System.Text.Encoding]::UTF8)
        try {
            return $reader.ReadToEnd()
        } finally {
            $reader.Dispose()
        }
    } finally {
        $httpResp.Close()
    }
}

function Search-BingCn {
    param(
        [string]$Query,
        [int]$MaxResults = 4
    )
    $encoded = [System.Uri]::EscapeDataString($Query)
    $url = "https://cn.bing.com/search?q=$encoded&setlang=zh-Hans&ensearch=0"
    $html = Invoke-HttpGetText -Url $url -TimeoutMs 8000
    $items = New-Object System.Collections.ArrayList

    $algoMatches = [System.Text.RegularExpressions.Regex]::Matches($html, '(?is)<li[^>]+class="[^"]*\bb_algo\b[^"]*"[^>]*>(.*?)</li>')
    foreach ($m in $algoMatches) {
        if ($items.Count -ge $MaxResults) { break }
        $block = $m.Groups[1].Value
        $linkMatch = [System.Text.RegularExpressions.Regex]::Match($block, '(?is)<h2[^>]*>.*?<a[^>]+href="([^"]+)"[^>]*>(.*?)</a>.*?</h2>')
        if (-not $linkMatch.Success) { continue }

        $href = [System.Net.WebUtility]::HtmlDecode($linkMatch.Groups[1].Value).Trim()
        $title = Clean-HtmlText -InputText $linkMatch.Groups[2].Value
        if ([string]::IsNullOrWhiteSpace($title) -or -not ($href -match '^https?://')) { continue }

        $snippet = ""
        $pMatch = [System.Text.RegularExpressions.Regex]::Match($block, '(?is)<p[^>]*>(.*?)</p>')
        if ($pMatch.Success) {
            $snippet = Clean-HtmlText -InputText $pMatch.Groups[1].Value
        } else {
            $capMatch = [System.Text.RegularExpressions.Regex]::Match($block, '(?is)<div[^>]+class="[^"]*b_caption[^"]*"[^>]*>(.*?)</div>')
            if ($capMatch.Success) {
                $snippet = Clean-HtmlText -InputText $capMatch.Groups[1].Value
            }
        }
        if ($snippet.Length -gt 240) { $snippet = $snippet.Substring(0, 240) + "..." }

        [void]$items.Add([PSCustomObject]@{
            title   = $title
            url     = $href
            snippet = $snippet
        })
    }
    return ,$items
}

function Search-BaiduBaike {
    param(
        [string]$Query
    )
    $candidates = New-Object System.Collections.ArrayList
    [void]$candidates.Add($Query)
    $tokens = @($Query -split '[\s,，、]+' | Where-Object { $_.Length -ge 2 })
    if ($tokens.Count -gt 1) {
        for ($i = $tokens.Count - 1; $i -ge 0; $i--) {
            if (-not $candidates.Contains($tokens[$i])) { [void]$candidates.Add($tokens[$i]) }
        }
    }

    $items = New-Object System.Collections.ArrayList
    foreach ($cand in $candidates) {
        $encoded = [System.Uri]::EscapeDataString($cand)
        $url = "https://baike.baidu.com/api/openapi/BaikeLemmaCardApi?scope=103&format=json&appid=379020&bk_key=$encoded&bk_length=400"
        $rawJson = Invoke-HttpGetText -Url $url -TimeoutMs 6000 -Accept "application/json"
        $parsed = $rawJson | ConvertFrom-Json
        if ($null -ne $parsed -and -not [string]::IsNullOrWhiteSpace([string]$parsed.title)) {
            $abs = Clean-HtmlText -InputText ([string]$parsed.abstract)
            $desc = Clean-HtmlText -InputText ([string]$parsed.desc)
            $snippet = if (-not [string]::IsNullOrWhiteSpace($abs)) { $abs } elseif (-not [string]::IsNullOrWhiteSpace($desc)) { $desc } else { "" }
            if (-not [string]::IsNullOrWhiteSpace($snippet)) {
                if ($snippet.Length -gt 280) { $snippet = $snippet.Substring(0, 280) + "..." }
                $pageUrl = if (-not [string]::IsNullOrWhiteSpace([string]$parsed.url)) { [string]$parsed.url } else { "https://baike.baidu.com/item/$encoded" }
                [void]$items.Add([PSCustomObject]@{
                    title   = [string]$parsed.title
                    url     = $pageUrl
                    snippet = $snippet
                })
                break
            }
        }
    }
    return ,$items
}

function Search-Wikipedia {
    param(
        [string]$Query,
        [string]$Lang = "zh",
        [int]$MaxResults = 4
    )
    $encoded = [System.Uri]::EscapeDataString($Query)
    $url = "https://$Lang.wikipedia.org/w/api.php?action=query&list=search&srsearch=$encoded&format=json&utf8=1&srlimit=$MaxResults"
    $rawJson = Invoke-HttpGetText -Url $url -TimeoutMs 8000 -Accept "application/json" -CustomUserAgent "TowerSimStudio/2.0 (https://localhost; local-desktop-research-tool)"
    $parsed = $rawJson | ConvertFrom-Json
    $items = New-Object System.Collections.ArrayList

    if ($null -ne $parsed -and $null -ne $parsed.query -and $null -ne $parsed.query.search) {
        foreach ($entry in $parsed.query.search) {
            if ($items.Count -ge $MaxResults) { break }
            $title = [string]$entry.title
            $snippet = Clean-HtmlText -InputText ([string]$entry.snippet)
            if ($snippet.Length -gt 240) { $snippet = $snippet.Substring(0, 240) + "..." }
            $pageUrl = "https://$Lang.wikipedia.org/wiki/" + [System.Uri]::EscapeDataString($title.Replace(" ", "_"))
            [void]$items.Add([PSCustomObject]@{
                title   = $title
                url     = $pageUrl
                snippet = $snippet
            })
        }
    }
    return ,$items
}

function Search-DuckDuckGo {
    param(
        [string]$Query,
        [int]$MaxResults = 4
    )
    $encoded = [System.Uri]::EscapeDataString($Query)
    $url = "https://html.duckduckgo.com/html/?q=$encoded"
    $html = Invoke-HttpGetText -Url $url -TimeoutMs 8000
    $items = New-Object System.Collections.ArrayList

    $linkMatches = [System.Text.RegularExpressions.Regex]::Matches($html, '(?is)<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>(.*?)</a>')
    $snipMatches = [System.Text.RegularExpressions.Regex]::Matches($html, '(?is)<(?:a|div)[^>]+class="[^"]*result__snippet[^"]*"[^>]*>(.*?)</(?:a|div)>')

    for ($i = 0; $i -lt $linkMatches.Count -and $items.Count -lt $MaxResults; $i++) {
        $rawHref = [System.Net.WebUtility]::HtmlDecode($linkMatches[$i].Groups[1].Value).Trim()
        $uddgMatch = [System.Text.RegularExpressions.Regex]::Match($rawHref, '(?:[?&])uddg=([^&]+)')
        $href = if ($uddgMatch.Success) { [System.Uri]::UnescapeDataString($uddgMatch.Groups[1].Value) } else { $rawHref }
        if ($href.StartsWith("//")) { $href = "https:" + $href }

        $title = Clean-HtmlText -InputText $linkMatches[$i].Groups[2].Value
        $snippet = if ($i -lt $snipMatches.Count) { Clean-HtmlText -InputText $snipMatches[$i].Groups[1].Value } else { "" }
        if ($snippet.Length -gt 240) { $snippet = $snippet.Substring(0, 240) + "..." }
        if ([string]::IsNullOrWhiteSpace($title)) { continue }

        [void]$items.Add([PSCustomObject]@{
            title   = $title
            url     = $href
            snippet = $snippet
        })
    }
    return ,$items
}

function Handle-WebSearch {
    param(
        [System.Net.HttpListenerRequest]$Request,
        [System.Net.HttpListenerResponse]$Response
    )

    Add-CorsHeaders -Response $Response
    $Response.Headers["X-TRPG-Proxy"] = "1"
    $Response.Headers["X-TowerSim-Server"] = $ServerVersion

    if ($Request.HttpMethod -eq "OPTIONS") {
        $Response.StatusCode = 204
        $Response.Close()
        return
    }

    if ($Request.HttpMethod -ne "POST") {
        $errJson = (@{ ok = $false; query = ""; source = "none"; results = @(); error = "Method not allowed. Use POST." } | ConvertTo-Json -Depth 6 -Compress)
        Send-TextResponse -Response $Response -StatusCode 405 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    $reader = $null
    try {
        $reader = New-Object System.IO.StreamReader($Request.InputStream, [System.Text.Encoding]::UTF8)
        $rawBody = $reader.ReadToEnd()
    } finally {
        if ($null -ne $reader) { $reader.Dispose() }
    }

    try {
        $reqObj = $rawBody | ConvertFrom-Json
    } catch {
        $errJson = (@{ ok = $false; query = ""; source = "none"; results = @(); error = "Invalid JSON request body." } | ConvertTo-Json -Depth 6 -Compress)
        Send-TextResponse -Response $Response -StatusCode 400 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    $query = if ($null -ne $reqObj.query) { ([string]$reqObj.query).Trim() } else { "" }
    $maxResults = 4
    if ($null -ne $reqObj.maxResults) {
        try {
            $parsedMax = [int]$reqObj.maxResults
            $maxResults = [Math]::Max(1, [Math]::Min(10, $parsedMax))
        } catch {
            $maxResults = 4
        }
    }

    if ([string]::IsNullOrWhiteSpace($query)) {
        $errJson = (@{ ok = $false; query = ""; source = "none"; results = @(); error = "Missing required field: query." } | ConvertTo-Json -Depth 6 -Compress)
        Send-TextResponse -Response $Response -StatusCode 400 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    $errors = New-Object System.Collections.ArrayList
    $results = New-Object System.Collections.ArrayList
    $sources = New-Object System.Collections.ArrayList

    try {
        $baikeRes = Search-BaiduBaike -Query $query
        if ($null -ne $baikeRes -and $baikeRes.Count -gt 0) {
            foreach ($r in $baikeRes) { [void]$results.Add($r) }
            [void]$sources.Add("baidu_baike")
        }
    } catch {
        [void]$errors.Add("baidu_baike: $($_.Exception.Message)")
    }

    if ($results.Count -lt $maxResults) {
        try {
            $wikiZh = Search-Wikipedia -Query $query -Lang "zh" -MaxResults ($maxResults - $results.Count)
            if ($null -ne $wikiZh -and $wikiZh.Count -gt 0) {
                foreach ($r in $wikiZh) { [void]$results.Add($r) }
                [void]$sources.Add("wikipedia_zh")
            }
        } catch {
            [void]$errors.Add("wikipedia_zh: $($_.Exception.Message)")
        }
    }

    if ($results.Count -eq 0) {
        try {
            $wikiEn = Search-Wikipedia -Query $query -Lang "en" -MaxResults $maxResults
            if ($null -ne $wikiEn -and $wikiEn.Count -gt 0) {
                foreach ($r in $wikiEn) { [void]$results.Add($r) }
                [void]$sources.Add("wikipedia_en")
            }
        } catch {
            [void]$errors.Add("wikipedia_en: $($_.Exception.Message)")
        }
    }

    if ($results.Count -eq 0) {
        try {
            $ddgRes = Search-DuckDuckGo -Query $query -MaxResults $maxResults
            if ($null -ne $ddgRes -and $ddgRes.Count -gt 0) {
                foreach ($r in $ddgRes) { [void]$results.Add($r) }
                [void]$sources.Add("duckduckgo")
            }
        } catch {
            [void]$errors.Add("duckduckgo: $($_.Exception.Message)")
        }
    }

    $source = if ($sources.Count -gt 0) { ($sources.ToArray() -join "+") } else { "none" }

    if ($results.Count -gt 0) {
        $payload = [PSCustomObject]@{
            ok      = $true
            query   = $query
            source  = $source
            results = @($results.ToArray())
        }
        $json = $payload | ConvertTo-Json -Depth 6 -Compress
        Send-TextResponse -Response $Response -StatusCode 200 -ContentType "application/json; charset=utf-8" -Body $json
    } else {
        $payload = [PSCustomObject]@{
            ok      = $false
            query   = $query
            source  = "none"
            results = @()
            error   = "未检索到匹配的公开词条，请尝试更简短的核心词（如角色名或专有名词）。"
        }
        $json = $payload | ConvertTo-Json -Depth 6 -Compress
        Send-TextResponse -Response $Response -StatusCode 200 -ContentType "application/json; charset=utf-8" -Body $json
    }
}

function Handle-LlmModels {
    param(
        [System.Net.HttpListenerRequest]$Request,
        [System.Net.HttpListenerResponse]$Response
    )

    Add-CorsHeaders -Response $Response
    $Response.Headers["X-TRPG-Proxy"] = "1"
    $Response.Headers["X-TowerSim-Server"] = $ServerVersion

    if ($Request.HttpMethod -eq "OPTIONS") {
        $Response.StatusCode = 204
        $Response.Close()
        return
    }

    if ($Request.HttpMethod -ne "POST") {
        $errJson = (@{ error = @{ message = "Method not allowed. Use POST." } } | ConvertTo-Json -Compress)
        Send-TextResponse -Response $Response -StatusCode 405 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    $reader = $null
    try {
        $reader = New-Object System.IO.StreamReader($Request.InputStream, [System.Text.Encoding]::UTF8)
        $rawBody = $reader.ReadToEnd()
    } finally {
        if ($null -ne $reader) { $reader.Dispose() }
    }

    try {
        $reqObj = $rawBody | ConvertFrom-Json
    } catch {
        $errJson = (@{ error = @{ message = "Invalid JSON request body." } } | ConvertTo-Json -Compress)
        Send-TextResponse -Response $Response -StatusCode 400 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    $baseUrl = if ($null -ne $reqObj.baseUrl) { ([string]$reqObj.baseUrl).Trim() } else { "" }
    $apiKey = if ($null -ne $reqObj.apiKey) { ([string]$reqObj.apiKey).Trim() } else { "" }

    if ([string]::IsNullOrWhiteSpace($baseUrl)) {
        $errJson = (@{ error = @{ message = "Missing required field: baseUrl." } } | ConvertTo-Json -Compress)
        Send-TextResponse -Response $Response -StatusCode 400 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    $targetUrl = Resolve-ModelsUrl -BaseUrl $baseUrl
    if (-not ($targetUrl -match "^(?i)https?://")) {
        $errJson = (@{ error = @{ message = "Invalid baseUrl scheme. Must be http:// or https://." } } | ConvertTo-Json -Compress)
        Send-TextResponse -Response $Response -StatusCode 400 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    try {
        $httpReq = [System.Net.HttpWebRequest]::Create($targetUrl)
        $httpReq.Method = "GET"
        $httpReq.Accept = "application/json"
        $httpReq.Timeout = 15000
        $httpReq.ReadWriteTimeout = 15000
        $httpReq.AllowAutoRedirect = $true
        $httpReq.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate
        if (-not [string]::IsNullOrWhiteSpace($apiKey)) {
            $httpReq.Headers.Add("Authorization", "Bearer $apiKey")
        }

        $httpResp = $httpReq.GetResponse()
        try {
            $statusCode = [int]$httpResp.StatusCode
            $respReader = New-Object System.IO.StreamReader($httpResp.GetResponseStream(), [System.Text.Encoding]::UTF8)
            try {
                $respBody = $respReader.ReadToEnd()
            } finally {
                $respReader.Dispose()
            }
            Send-TextResponse -Response $Response -StatusCode $statusCode -ContentType "application/json; charset=utf-8" -Body $respBody
        } finally {
            $httpResp.Close()
        }
    } catch [System.Net.WebException] {
        $webEx = $_.Exception
        if ($null -ne $webEx.Response) {
            $errResp = [System.Net.HttpWebResponse]$webEx.Response
            try {
                $statusCode = [int]$errResp.StatusCode
                $errReader = New-Object System.IO.StreamReader($errResp.GetResponseStream(), [System.Text.Encoding]::UTF8)
                try {
                    $errBody = $errReader.ReadToEnd()
                } finally {
                    $errReader.Dispose()
                }
                if ([string]::IsNullOrWhiteSpace($errBody)) {
                    $errBody = (@{ error = @{ message = $webEx.Message } } | ConvertTo-Json -Compress)
                }
                Send-TextResponse -Response $Response -StatusCode $statusCode -ContentType "application/json; charset=utf-8" -Body $errBody
            } finally {
                $errResp.Close()
            }
        } else {
            $errJson = (@{ error = @{ message = "Upstream connection failed: $($webEx.Message)" } } | ConvertTo-Json -Compress)
            Send-TextResponse -Response $Response -StatusCode 502 -ContentType "application/json; charset=utf-8" -Body $errJson
        }
    } catch {
        $errJson = (@{ error = @{ message = "Models proxy internal error: $($_.Exception.Message)" } } | ConvertTo-Json -Compress)
        Send-TextResponse -Response $Response -StatusCode 500 -ContentType "application/json; charset=utf-8" -Body $errJson
    }
}

function Handle-ParseNovel {
    param(
        [System.Net.HttpListenerRequest]$Request,
        [System.Net.HttpListenerResponse]$Response
    )

    Add-CorsHeaders -Response $Response
    $Response.Headers["X-TRPG-Proxy"] = "1"
    $Response.Headers["X-TowerSim-Server"] = $ServerVersion

    if ($Request.HttpMethod -eq "OPTIONS") {
        $Response.StatusCode = 204
        $Response.Close()
        return
    }

    $ser = New-LargeJsonSerializer

    if ($Request.HttpMethod -ne "POST") {
        $errJson = $ser.Serialize(@{ ok = $false; error = "Method not allowed. Use POST."; warnings = @() })
        Send-TextResponse -Response $Response -StatusCode 405 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    $readRes = Read-RequestBodyStringWithLimit -Request $Request -MaxBytes $MaxParseNovelBodyBytes
    if ($readRes.TooLarge) {
        $errJson = $ser.Serialize(@{ ok = $false; error = "请求体超过 60MB 上限，请拆分成较小分卷后重试。"; warnings = @() })
        Send-TextResponse -Response $Response -StatusCode 413 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    $reqObj = $null
    try {
        $reqObj = $ser.DeserializeObject($readRes.Body)
    } catch {
        $errJson = $ser.Serialize(@{ ok = $false; error = "Invalid JSON request body: $($_.Exception.Message)"; warnings = @() })
        Send-TextResponse -Response $Response -StatusCode 400 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    if ($null -eq $reqObj) {
        $errJson = $ser.Serialize(@{ ok = $false; error = "Empty request payload."; warnings = @() })
        Send-TextResponse -Response $Response -StatusCode 400 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    $filename = if ($reqObj.ContainsKey("filename") -and $null -ne $reqObj["filename"]) { [string]$reqObj["filename"] } else { "novel.txt" }
    $contentBase64 = if ($reqObj.ContainsKey("contentBase64") -and $null -ne $reqObj["contentBase64"]) { [string]$reqObj["contentBase64"] } else { "" }

    if ([string]::IsNullOrWhiteSpace($contentBase64)) {
        $errJson = $ser.Serialize(@{ ok = $false; error = "Missing required field: contentBase64."; warnings = @() })
        Send-TextResponse -Response $Response -StatusCode 400 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    # Strip optional data URL prefix (e.g. data:application/octet-stream;base64,...)
    $commaIdx = $contentBase64.IndexOf(",")
    if ($commaIdx -ge 0 -and $contentBase64.Substring(0, $commaIdx) -match "(?i)^data:.*;base64$") {
        $contentBase64 = $contentBase64.Substring($commaIdx + 1)
    }

    $warnings = New-Object System.Collections.ArrayList
    $ext = [System.IO.Path]::GetExtension($filename).ToLowerInvariant()
    $format = if ([string]::IsNullOrEmpty($ext)) { "txt" } else { $ext.TrimStart(".") }

    try {
        [byte[]]$fileBytes = [System.Convert]::FromBase64String($contentBase64)
        $parsedText = ""
        $encodingLabel = "UTF-8"
        $chapterCount = 1

        switch ($ext) {
            ".epub" {
                $r = Parse-EpubBytes -Bytes $fileBytes -Warnings $warnings
                $parsedText = $r.Text
                $encodingLabel = $r.Encoding
                $chapterCount = $r.ChapterCount
            }
            ".docx" {
                $r = Parse-DocxBytes -Bytes $fileBytes -Warnings $warnings
                $parsedText = $r.Text
                $encodingLabel = $r.Encoding
                $chapterCount = $r.ChapterCount
            }
            ".zip" {
                $r = Parse-ZipBytes -Bytes $fileBytes -Warnings $warnings
                $parsedText = $r.Text
                $encodingLabel = $r.Encoding
                $chapterCount = $r.ChapterCount
            }
            { $_ -eq ".html" -or $_ -eq ".htm" } {
                $dec = Decode-BytesAutoEncoding -Bytes $fileBytes
                $parsedText = Clean-HtmlToParagraphs -HtmlText $dec.Text
                $encodingLabel = $dec.Encoding
                $chapterCount = if ([string]::IsNullOrWhiteSpace($parsedText)) { 0 } else { 1 }
            }
            ".rtf" {
                $r = Parse-RtfBytes -Bytes $fileBytes -Warnings $warnings
                $parsedText = $r.Text
                $encodingLabel = $r.Encoding
                $chapterCount = $r.ChapterCount
            }
            default {
                $dec = Decode-BytesAutoEncoding -Bytes $fileBytes
                $parsedText = $dec.Text.Replace("`r`n", "`n").Replace("`r", "`n")
                $encodingLabel = $dec.Encoding
                $chapterCount = if ([string]::IsNullOrWhiteSpace($parsedText)) { 0 } else { 1 }
            }
        }

        if ([string]::IsNullOrWhiteSpace($parsedText)) {
            [void]$warnings.Add("解析完成，但提取到的正文内容为空。")
        }

        $respObj = @{
            ok           = $true
            text         = $parsedText
            format       = $format
            encoding     = $encodingLabel
            chapterCount = [int]$chapterCount
            warnings     = @($warnings.ToArray())
        }
        $json = $ser.Serialize($respObj)
        Send-TextResponse -Response $Response -StatusCode 200 -ContentType "application/json; charset=utf-8" -Body $json
    } catch {
        $respObj = @{
            ok       = $false
            error    = "解析 .$format 文件失败：$($_.Exception.Message)"
            warnings = @($warnings.ToArray())
        }
        $json = $ser.Serialize($respObj)
        Send-TextResponse -Response $Response -StatusCode 200 -ContentType "application/json; charset=utf-8" -Body $json
    }
}

function Handle-LlmProxy {
    param(
        [System.Net.HttpListenerRequest]$Request,
        [System.Net.HttpListenerResponse]$Response
    )

    Add-CorsHeaders -Response $Response
    $Response.Headers["X-TRPG-Proxy"] = "1"
    $Response.Headers["X-TowerSim-Server"] = $ServerVersion

    if ($Request.HttpMethod -eq "OPTIONS") {
        $Response.StatusCode = 204
        $Response.Close()
        return
    }

    if ($Request.HttpMethod -ne "POST") {
        $errJson = (@{ error = @{ message = "Method not allowed. Use POST." } } | ConvertTo-Json -Compress)
        Send-TextResponse -Response $Response -StatusCode 405 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    $reader = $null
    try {
        $reader = New-Object System.IO.StreamReader($Request.InputStream, [System.Text.Encoding]::UTF8)
        $rawBody = $reader.ReadToEnd()
    } finally {
        if ($null -ne $reader) { $reader.Dispose() }
    }

    try {
        $reqObj = $rawBody | ConvertFrom-Json
    } catch {
        $errJson = (@{ error = @{ message = "Invalid JSON request body." } } | ConvertTo-Json -Compress)
        Send-TextResponse -Response $Response -StatusCode 400 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    $baseUrl = [string]$reqObj.baseUrl
    $apiKey = [string]$reqObj.apiKey
    $payload = $reqObj.payload

    if ([string]::IsNullOrWhiteSpace($baseUrl) -or [string]::IsNullOrWhiteSpace($apiKey) -or $null -eq $payload) {
        $errJson = (@{ error = @{ message = "Missing required fields: baseUrl, apiKey, or payload." } } | ConvertTo-Json -Compress)
        Send-TextResponse -Response $Response -StatusCode 400 -ContentType "application/json; charset=utf-8" -Body $errJson
        return
    }

    $targetUrl = Resolve-ChatCompletionsUrl -BaseUrl $baseUrl
    $payloadJson = $payload | ConvertTo-Json -Depth 20 -Compress
    $payloadBytes = [System.Text.Encoding]::UTF8.GetBytes($payloadJson)

    try {
        $httpReq = [System.Net.HttpWebRequest]::Create($targetUrl)
        $httpReq.Method = "POST"
        $httpReq.ContentType = "application/json; charset=utf-8"
        $httpReq.Accept = "application/json"
        $httpReq.Timeout = 120000
        $httpReq.ReadWriteTimeout = 120000
        $httpReq.Headers.Add("Authorization", "Bearer $apiKey")
        $httpReq.ContentLength = $payloadBytes.Length

        $reqStream = $httpReq.GetRequestStream()
        try {
            $reqStream.Write($payloadBytes, 0, $payloadBytes.Length)
        } finally {
            $reqStream.Close()
        }

        $httpResp = $httpReq.GetResponse()
        try {
            $statusCode = [int]$httpResp.StatusCode
            $respReader = New-Object System.IO.StreamReader($httpResp.GetResponseStream(), [System.Text.Encoding]::UTF8)
            try {
                $respBody = $respReader.ReadToEnd()
            } finally {
                $respReader.Dispose()
            }
            Send-TextResponse -Response $Response -StatusCode $statusCode -ContentType "application/json; charset=utf-8" -Body $respBody
        } finally {
            $httpResp.Close()
        }
    } catch [System.Net.WebException] {
        $webEx = $_.Exception
        if ($null -ne $webEx.Response) {
            $errResp = [System.Net.HttpWebResponse]$webEx.Response
            try {
                $statusCode = [int]$errResp.StatusCode
                $errReader = New-Object System.IO.StreamReader($errResp.GetResponseStream(), [System.Text.Encoding]::UTF8)
                try {
                    $errBody = $errReader.ReadToEnd()
                } finally {
                    $errReader.Dispose()
                }
                if ([string]::IsNullOrWhiteSpace($errBody)) {
                    $errBody = (@{ error = @{ message = $webEx.Message } } | ConvertTo-Json -Compress)
                }
                Send-TextResponse -Response $Response -StatusCode $statusCode -ContentType "application/json; charset=utf-8" -Body $errBody
            } finally {
                $errResp.Close()
            }
        } else {
            $errJson = (@{ error = @{ message = "Upstream connection failed: $($webEx.Message)" } } | ConvertTo-Json -Compress)
            Send-TextResponse -Response $Response -StatusCode 502 -ContentType "application/json; charset=utf-8" -Body $errJson
        }
    } catch {
        $errJson = (@{ error = @{ message = "Proxy internal error: $($_.Exception.Message)" } } | ConvertTo-Json -Compress)
        Send-TextResponse -Response $Response -StatusCode 500 -ContentType "application/json; charset=utf-8" -Body $errJson
    }
}

function Handle-StaticFile {
    param(
        [System.Net.HttpListenerRequest]$Request,
        [System.Net.HttpListenerResponse]$Response
    )

    $rawPath = [System.Uri]::UnescapeDataString($Request.Url.AbsolutePath)
    if ([string]::IsNullOrEmpty($rawPath) -or $rawPath -eq "/") {
        $rawPath = "/index.html"
    }

    $relativePath = $rawPath.TrimStart("/").Replace("/", [System.IO.Path]::DirectorySeparatorChar)
    $fullPath = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($RootDir, $relativePath))

    # Prevent directory traversal outside RootDir
    $rootWithSep = $RootDir.TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
    if (-not ($fullPath.StartsWith($rootWithSep, [System.StringComparison]::OrdinalIgnoreCase) -or $fullPath.Equals($RootDir, [System.StringComparison]::OrdinalIgnoreCase))) {
        Send-TextResponse -Response $Response -StatusCode 403 -ContentType "text/plain; charset=utf-8" -Body "403 Forbidden"
        return
    }

    if ([System.IO.Directory]::Exists($fullPath)) {
        $fullPath = [System.IO.Path]::Combine($fullPath, "index.html")
    }

    if (-not [System.IO.File]::Exists($fullPath)) {
        Send-TextResponse -Response $Response -StatusCode 404 -ContentType "text/plain; charset=utf-8" -Body "404 Not Found: $rawPath"
        return
    }

    $ext = [System.IO.Path]::GetExtension($fullPath).ToLowerInvariant()
    $contentType = if ($MimeTypes.ContainsKey($ext)) { $MimeTypes[$ext] } else { "application/octet-stream" }

    $fileBytes = [System.IO.File]::ReadAllBytes($fullPath)
    $Response.StatusCode = 200
    $Response.ContentType = $contentType
    $Response.Headers["Cache-Control"] = "no-cache"
    $Response.Headers["X-TowerSim-Server"] = $ServerVersion
    $Response.ContentLength64 = $fileBytes.Length
    $Response.OutputStream.Write($fileBytes, 0, $fileBytes.Length)
    $Response.OutputStream.Close()
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($Prefix)

try {
    $listener.Start()
} catch {
    Write-Host "[ERROR] Failed to start HTTP server on $Prefix" -ForegroundColor Red
    Write-Host "        $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "        Tip: Try another port with .\start.ps1 -Port 8766" -ForegroundColor Yellow
    exit 1
}

Write-Host ""
Write-Host "==============================================================" -ForegroundColor Cyan
Write-Host "     塔模拟 · TowerSim Studio v1.6 - Local Server Ready!      " -ForegroundColor Cyan
Write-Host "==============================================================" -ForegroundColor Cyan
Write-Host "   App URL     : $Prefix" -ForegroundColor Green
Write-Host "   LLM Proxy   : ${Prefix}api/llm-proxy   (POST / OPTIONS)" -ForegroundColor Green
Write-Host "   LLM Models  : ${Prefix}api/llm-models  (POST / OPTIONS)" -ForegroundColor Green
Write-Host "   Parse Novel : ${Prefix}api/parse-novel (POST / OPTIONS, max 60MB)" -ForegroundColor Green
Write-Host "   Web Search  : ${Prefix}api/web-search  (POST / OPTIONS)" -ForegroundColor Green
Write-Host "   Root Dir    : $RootDir" -ForegroundColor Gray
Write-Host "   Press Ctrl+C to stop the server." -ForegroundColor Yellow
Write-Host "==============================================================" -ForegroundColor Cyan
Write-Host ""

try {
    while ($listener.IsListening) {
        $async = $listener.BeginGetContext($null, $null)
        while (-not $async.AsyncWaitHandle.WaitOne(200)) {
            if (-not $listener.IsListening) { break }
        }
        if (-not $listener.IsListening) { break }

        $context = $null
        try {
            $context = $listener.EndGetContext($async)
        } catch {
            continue
        }

        $req = $context.Request
        $res = $context.Response
        $path = $req.Url.AbsolutePath

        try {
            if ($path -eq "/api/llm-proxy") {
                Write-Host ("[PROXY]  {0} {1}" -f $req.HttpMethod, $path) -ForegroundColor Magenta
                Handle-LlmProxy -Request $req -Response $res
            } elseif ($path -eq "/api/llm-models") {
                Write-Host ("[MODELS] {0} {1}" -f $req.HttpMethod, $path) -ForegroundColor Blue
                Handle-LlmModels -Request $req -Response $res
            } elseif ($path -eq "/api/parse-novel") {
                Write-Host ("[PARSE]  {0} {1}" -f $req.HttpMethod, $path) -ForegroundColor DarkCyan
                Handle-ParseNovel -Request $req -Response $res
            } elseif ($path -eq "/api/web-search") {
                Write-Host ("[SEARCH] {0} {1}" -f $req.HttpMethod, $path) -ForegroundColor Cyan
                Handle-WebSearch -Request $req -Response $res
            } else {
                Handle-StaticFile -Request $req -Response $res
            }
        } catch {
            Write-Host ("[ERR]    {0} {1} -> {2}" -f $req.HttpMethod, $path, $_.Exception.Message) -ForegroundColor Red
            try {
                Send-TextResponse -Response $res -StatusCode 500 -ContentType "text/plain; charset=utf-8" -Body "500 Internal Server Error"
            } catch {
                # Response stream may already be closed
            }
        }
    }
} finally {
    Write-Host ""
    Write-Host "Shutting down 塔模拟 · TowerSim Studio server..." -ForegroundColor Yellow
    if ($listener.IsListening) { $listener.Stop() }
    $listener.Close()
    Write-Host "Server stopped cleanly." -ForegroundColor Green
}
