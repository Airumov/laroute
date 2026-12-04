param(
    [int]$Port = 8765
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$prefix = "http://localhost:$Port/"

$mime = @{
    '.html'   = 'text/html; charset=utf-8'
    '.css'    = 'text/css; charset=utf-8'
    '.js'     = 'text/javascript; charset=utf-8'
    '.json'   = 'application/json; charset=utf-8'
    '.webmanifest' = 'application/manifest+json; charset=utf-8'
    '.svg'    = 'image/svg+xml'
    '.png'    = 'image/png'
    '.jpg'    = 'image/jpeg'
    '.jpeg'   = 'image/jpeg'
    '.gif'    = 'image/gif'
    '.ico'    = 'image/x-icon'
    '.txt'    = 'text/plain; charset=utf-8'
    '.pdf'    = 'application/pdf'
}

$listener = [System.Net.HttpListener]::new()
$listener.Prefixes.Add($prefix)
$listener.Start()
Write-Host "laRoute работает: $prefix  (остановка: Ctrl+C)"

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $path = $context.Request.Url.AbsolutePath
        if ($path -eq '/') { $path = '/index.html' }
        $file = Join-Path $root ($path -replace '/', '\')
        $file = [System.IO.Path]::GetFullPath($file)
        if (-not $file.StartsWith($root)) {
            $context.Response.StatusCode = 403
            $context.Response.Close()
            continue
        }
        if (Test-Path $file -PathType Leaf) {
            $ext = [System.IO.Path]::GetExtension($file).ToLower()
            $context.Response.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
            $bytes = [System.IO.File]::ReadAllBytes($file)
            $context.Response.ContentLength64 = $bytes.Length
            $context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
        } else {
            $context.Response.StatusCode = 404
        }
        $context.Response.Close()
    }
}
finally {
    $listener.Stop()
}
