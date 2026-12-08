Add-Type -AssemblyName System.Net.Http
$handler = New-Object System.Net.Http.HttpClientHandler
$handler.UseProxy = $false
$client = New-Object System.Net.Http.HttpClient($handler)
$client.Timeout = [TimeSpan]::FromSeconds(120)
function Call($method, $path, $token, $body) {
  $m = [System.Net.Http.HttpMethod]::new($method)
  $req = New-Object System.Net.Http.HttpRequestMessage($m, "http://localhost:5000/api$path")
  $req.Headers.Add('Accept', 'application/json')
  if ($token) { $req.Headers.Add('Authorization', "Bearer $token") }
  if ($body) {
    $json = $body | ConvertTo-Json -Depth 10 -Compress
    $req.Content = New-Object System.Net.Http.StringContent($json, [System.Text.Encoding]::UTF8, 'application/json')
  }
  $resp = $client.SendAsync($req).GetAwaiter().GetResult()
  $text = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  $parsed = $null; if ($text) { try { $parsed = $text | ConvertFrom-Json } catch { $parsed = $text } }
  return @{ status = [int]$resp.StatusCode; json = $parsed }
}
function Upload($token, $folder, $file) {
  $bytes = [System.IO.File]::ReadAllBytes((Resolve-Path $file))
  $content = New-Object System.Net.Http.MultipartFormDataContent
  $fc = New-Object System.Net.Http.ByteArrayContent(, $bytes)
  $fc.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::Parse('image/jpeg')
  $content.Add($fc, 'image', 'foto.jpg')
  $content.Add((New-Object System.Net.Http.StringContent($folder)), 'folder')
  $req = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, 'http://localhost:5000/api/uploads/image')
  $req.Headers.Add('Accept', 'application/json')
  $req.Headers.Add('Authorization', "Bearer $token")
  $req.Content = $content
  $resp = $client.SendAsync($req).GetAwaiter().GetResult()
  $text = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  $parsed = $text | ConvertFrom-Json
  return @{ status = [int]$resp.StatusCode; json = $parsed }
}
function Show($label, $r) {
  $code = ''; $msg = $r.json.message
  if ($r.json.error) { $code = $r.json.error.code }
  Write-Output ("{0,-34} HTTP {1,-3} {2,-20} {3}" -f $label, $r.status, $code, $msg)
}

$envLines = Get-Content .env
$adminEmail = ''; $adminPass = ''
foreach ($l in $envLines) { if ($l -match '^ADMIN_EMAIL=(.*)$') { $adminEmail = $matches[1].Trim('"') }; if ($l -match '^ADMIN_PASSWORD=(.*)$') { $adminPass = $matches[1].Trim('"') } }
$admTok = (Call POST '/auth/login' $null @{ email = $adminEmail; password = $adminPass }).json.data.accessToken

$r = Upload $admTok 'avatars' 'scripts\tmp-hero\hero3.jpg'
Show 'upload admin folder avatars' $r
if ($r.status -eq 201) { Write-Output ('   ' + $r.json.data.url) }

$r2 = Upload $admTok 'sembarang' 'scripts\tmp-hero\hero3.jpg'
Show 'upload admin folder acak -> tickets' $r2
