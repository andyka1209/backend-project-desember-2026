Add-Type -AssemblyName System.Net.Http
$handler = New-Object System.Net.Http.HttpClientHandler
$handler.UseProxy = $false
$client = New-Object System.Net.Http.HttpClient($handler)
$client.Timeout = [TimeSpan]::FromSeconds(60)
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
function Show($label, $r) {
  $msg = ''; $code = ''
  if ($r.json -is [psobject]) { $msg = $r.json.message; if ($r.json.error) { $code = $r.json.error.code } }
  Write-Output ("{0,-40} HTTP {1,-3} {2,-18} {3}" -f $label, $r.status, $code, $msg)
}

# 1. Hero endpoint (publik, tanpa token)
$hero = Call GET '/hero/images' $null $null
Show 'GET /hero/images (publik)' $hero
$images = @($hero.json.data.images)
Write-Output ("   jumlah foto: {0}" -f $images.Count)
foreach ($u in $images) {
  try {
    $head = $client.SendAsync((New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Head, $u))).GetAwaiter().GetResult()
    Write-Output ("   {0} -> HTTP {1}" -f $u, [int]$head.StatusCode)
  } catch { Write-Output ("   {0} -> GAGAL {1}" -f $u, $_.Exception.Message) }
}

# 2. Register + login customer
$stamp = Get-Date -Format 'HHmmss'
$email = "av$stamp@example.com"
Call POST '/auth/register' $null @{ name = 'Avatar Uji'; email = $email; password = 'Rahasia123' } | Out-Null
$tok = (Call POST '/auth/login' $null @{ email = $email; password = 'Rahasia123' }).json.data.accessToken
$me = Call GET '/auth/me' $tok $null
Show 'GET /auth/me (sebelum)' $me
Write-Output ('   avatarUrl awal: ' + $me.json.data.avatarUrl)

# 3. Upload avatar (multipart) tanpa package tambahan
$avatarUrl = $images[0]
$set = Call PATCH '/auth/me' $tok @{ avatarUrl = $avatarUrl }
Show 'PATCH /auth/me { avatarUrl }' $set

$me2 = Call GET '/auth/me' $tok $null
Show 'GET /auth/me (sesudah)' $me2
Write-Output ('   avatarUrl sekarang: ' + $me2.json.data.avatarUrl + ' | cocok: ' + ($me2.json.data.avatarUrl -eq $avatarUrl))

# 4. Validasi avatarUrl
Show 'PATCH avatarUrl string biasa (harus 400)' (Call PATCH '/auth/me' $tok @{ avatarUrl = 'bukan-url' })
Show 'PATCH avatarUrl http:// (harus 400)' (Call PATCH '/auth/me' $tok @{ avatarUrl = 'http://contoh.com/a.jpg' })

# 5. Hapus avatar
Show 'PATCH avatarUrl null (hapus)' (Call PATCH '/auth/me' $tok @{ avatarUrl = $null })
$me3 = Call GET '/auth/me' $tok $null
Write-Output ('   avatarUrl setelah hapus: ' + $me3.json.data.avatarUrl)

# 6. Upload foto asset uji (login admin) ke endpoint dengan folder avatars
$envLines = Get-Content .env
$adminEmail = ''; $adminPass = ''
foreach ($l in $envLines) { if ($l -match '^ADMIN_EMAIL=(.*)$') { $adminEmail = $matches[1].Trim('"') }; if ($l -match '^ADMIN_PASSWORD=(.*)$') { $adminPass = $matches[1].Trim('"') } }
$admTok = (Call POST '/auth/login' $null @{ email = $adminEmail; password = $adminPass }).json.data.accessToken

$custTok = $tok
$bytes = [System.IO.File]::ReadAllBytes((Resolve-Path 'scripts\tmp-hero\hero1.jpg'))
$content = New-Object System.Net.Http.MultipartFormDataContent
$fileContent = New-Object System.Net.Http.ByteArrayContent(,$bytes)
$fileContent.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::Parse('image/jpeg')
$content.Add($fileContent, 'image', 'avatar.jpg')
$content.Add((New-Object System.Net.Http.StringContent('avatars')), 'folder')
$req = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, 'http://localhost:5000/api/uploads/image?folder=avatars')
$req.Headers.Add('Accept', 'application/json')
$req.Headers.Add('Authorization', "Bearer $custTok")
$req.Content = $content
$resp = $client.SendAsync($req).GetAwaiter().GetResult()
$text = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
$parsed = $text | ConvertFrom-Json
Write-Output ("UPLOAD avatar multipart              HTTP {0} {1} {2}" -f [int]$resp.StatusCode, $parsed.error.code, $parsed.message)
if ([int]$resp.StatusCode -eq 201) { Write-Output ('   url: ' + $parsed.data.url) }
