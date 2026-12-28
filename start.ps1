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

$RootDir = [System.IO.Path]::GetFullPath($PSScriptRoot)
$Prefix = "http://127.0.0.1:$Port/"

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

function Resolve-ChatCompletionsUrl {
    param([string]$BaseUrl)
    $clean = $BaseUrl.Trim().TrimEnd("/")
    if ($clean -match "(?i)/chat/completions$") {
        return $clean
    }
    return "$clean/chat/completions"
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
        # Prefer last token (often character/term name) then first token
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
        # Unwrap DuckDuckGo uddg redirect parameter if present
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
    $Response.Headers["X-TowerSim-Server"] = "1.5"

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

    # Provider 1: Baidu Baike OpenAPI (fast, exact Chinese encyclopedia lemma, works direct in China)
    try {
        $baikeRes = Search-BaiduBaike -Query $query
        if ($null -ne $baikeRes -and $baikeRes.Count -gt 0) {
            foreach ($r in $baikeRes) { [void]$results.Add($r) }
            [void]$sources.Add("baidu_baike")
        }
    } catch {
        [void]$errors.Add("baidu_baike: $($_.Exception.Message)")
    }

    # Provider 2: Wikipedia Chinese API (multi-result lore/history/concept search)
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

    # Provider 3: Wikipedia English API (great for international IP / games / tech)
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

    # Provider 4: DuckDuckGo HTML fallback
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

function Handle-LlmProxy {
    param(
        [System.Net.HttpListenerRequest]$Request,
        [System.Net.HttpListenerResponse]$Response
    )

    Add-CorsHeaders -Response $Response
    $Response.Headers["X-TRPG-Proxy"] = "1"
    $Response.Headers["X-TowerSim-Server"] = "1.5"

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
Write-Host "     塔模拟 · TowerSim Studio v1.5 - Local Server Ready!      " -ForegroundColor Cyan
Write-Host "==============================================================" -ForegroundColor Cyan
Write-Host "   App URL    : $Prefix" -ForegroundColor Green
Write-Host "   LLM Proxy  : ${Prefix}api/llm-proxy  (POST / OPTIONS)" -ForegroundColor Green
Write-Host "   Web Search : ${Prefix}api/web-search (POST / OPTIONS)" -ForegroundColor Green
Write-Host "   Root Dir   : $RootDir" -ForegroundColor Gray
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
