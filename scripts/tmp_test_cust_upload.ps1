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
function Upload($token, $folder) {
  $bytes = [System.IO.File]::ReadAllBytes((Resolve-Path 'scripts\tmp-hero\hero2.jpg'))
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
  return @{ status = [int]$resp.StatusCode; json = ($text | ConvertFrom-Json) }
}
function Show($label, $r) {
  $code = ''; if ($r.json.error) { $code = $r.json.error.code }
  Write-Output ("{0,-38} HTTP {1,-3} {2,-18} {3}" -f $label, $r.status, $code, $r.json.message)
}

$stamp = Get-Date -Format 'HHmmss'
$email = "avcust$stamp@example.com"
Call POST '/auth/register' $null @{ name = 'Cust Avatar'; email = $email; password = 'Rahasia123' } | Out-Null
$tok = (Call POST '/auth/login' $null @{ email = $email; password = 'Rahasia123' }).json.data.accessToken

$ok = Upload $tok 'avatars'
Show 'customer upload avatars (harus 201)' $ok
$url = ''
if ($ok.status -eq 201) { $url = $ok.json.data.url }
Show 'customer upload tickets (harus 403)' (Upload $tok 'tickets')

# Simpan URL hasil upload -> profil
$set = Call PATCH '/auth/me' $tok @{ avatarUrl = $url }
Show 'PATCH avatarUrl hasil upload' $set
$me = Call GET '/auth/me' $tok $null
Write-Output ('   avatarUrl profil: ' + $me.json.data.avatarUrl)
Write-Output ('   URL foto bisa diakses: ' + [int](New-Object System.Net.Http.HttpClient).SendAsync((New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Head, $url))).GetAwaiter().GetResult().StatusCode)

if ($url) { Set-Content -Path scripts\tmp-avatar-url.txt -Value $url }
