# Builds the real-producer PDFs that src/lib/pdf/realworld.test.ts edits (M8 real-world check).
# Offline: it only drives tools already installed. A producer that is missing is skipped, and
# the test skips its fixture, so the suite passes on any machine.
#
#   powershell -ExecutionPolicy Bypass -File scripts/make-qa-pdfs.ps1
#
# Every page holds only text written here, so the outputs may be committed (each is small).
$ErrorActionPreference = 'Stop'
$out = Join-Path $PSScriptRoot '..\src\lib\pdf\fixtures\real'
New-Item -ItemType Directory -Force $out | Out-Null
$out = (Resolve-Path $out).Path
$tmp = Join-Path ([IO.Path]::GetTempPath()) 'pdf-reader-qa'
New-Item -ItemType Directory -Force $tmp | Out-Null

# The same three lines in every source, so the test can name the line it rewords.
$title = 'Quarterly report for the garden club'
$body = 'The quick brown fox jumps over the lazy dog.'
# Written as HTML character references: Windows PowerShell reads a BOM-less script as ANSI.
# They spell 日本語のテキストを編集します ("editing Japanese text").
$cjk = '&#x65E5;&#x672C;&#x8A9E;&#x306E;&#x30C6;&#x30AD;&#x30B9;&#x30C8;&#x3092;&#x7DE8;&#x96C6;&#x3057;&#x307E;&#x3059;'

# --- Chrome "Save as PDF" (Skia). The CJK paragraph makes Chrome embed an Identity-H CID font.
$chrome = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($chrome) {
  $html = Join-Path $tmp 'chrome.html'
  @"
<!doctype html><meta charset="utf-8"><title>qa</title>
<style>body{font-family:Arial,sans-serif;font-size:16px;margin:72px} p.cjk{font-family:'Yu Gothic','MS Gothic',sans-serif}</style>
<h1>$title</h1>
<p>$body</p>
<p class="cjk">$cjk</p>
"@ | Set-Content -Encoding utf8 $html
  $pdf = Join-Path $out 'chrome.pdf'
  # A throwaway profile so the user's own browser profile is never touched.
  & $chrome --headless --disable-gpu --no-pdf-header-footer "--user-data-dir=$tmp\profile" "--print-to-pdf=$pdf" $html | Out-Null
  Write-Host "chrome.pdf from $chrome"
} else { Write-Host 'Chrome/Edge: not available on this machine' }

# --- Word, through its COM automation (only if Word is installed).
try { $word = New-Object -ComObject Word.Application } catch { $word = $null }
if ($word) {
  try {
    $word.Visible = $false
    $doc = $word.Documents.Add()
    $doc.Content.Text = "$title`r$body`rA second paragraph keeps the page from being a single line."
    $head = $doc.Paragraphs.Item(1).Range
    $head.Font.Size = 18
    $head.Font.Bold = 1
    # Otherwise the Office user's name lands in /Author and the XMP metadata. (Late-bound COM
    # property access through PowerShell fails here, so it goes through InvokeMember;
    # RemovePersonalInformation would raise a hidden prompt and hang.)
    $word.DisplayAlerts = 0
    $author = [System.__ComObject].InvokeMember('Item', 'GetProperty', $null, $doc.BuiltInDocumentProperties, @('Author'))
    [System.__ComObject].InvokeMember('Value', 'SetProperty', $null, $author, @('pdf-reader QA')) | Out-Null
    # Word hangs on an invisible prompt when the export would overwrite a file, so it writes a
    # fresh file in the temp folder, which is then copied over.
    $wpdf = Join-Path $tmp 'word.pdf'
    Remove-Item $wpdf -ErrorAction SilentlyContinue
    $doc.SaveAs2($wpdf, 17) # 17 = wdFormatPDF
    $doc.Close(0)
    Copy-Item $wpdf (Join-Path $out 'word.pdf') -Force
    Write-Host 'word.pdf from Word'
  } finally { $word.Quit() }
} else { Write-Host 'Word: not available on this machine' }

# --- LibreOffice and LaTeX, when installed.
$soffice = Get-Command soffice -ErrorAction SilentlyContinue
if (-not $soffice -and (Test-Path "$env:ProgramFiles\LibreOffice\program\soffice.exe")) { $soffice = "$env:ProgramFiles\LibreOffice\program\soffice.exe" }
if ($soffice) {
  $txt = Join-Path $tmp 'libreoffice.txt'
  "$title`n$body" | Set-Content -Encoding utf8 $txt
  & $soffice --headless --convert-to pdf --outdir $out $txt | Out-Null
  Write-Host 'libreoffice.pdf from LibreOffice'
} else { Write-Host 'LibreOffice: not available on this machine' }

if (Get-Command pdflatex -ErrorAction SilentlyContinue) {
  $tex = Join-Path $tmp 'latex.tex'
  "\documentclass{article}\begin{document}\section*{$title}$body\end{document}" | Set-Content -Encoding ascii $tex
  & pdflatex -interaction=nonstopmode "-output-directory=$out" $tex | Out-Null
  Remove-Item (Join-Path $out 'latex.aux'), (Join-Path $out 'latex.log') -ErrorAction SilentlyContinue
  Write-Host 'latex.pdf from pdflatex'
} else { Write-Host 'LaTeX: not available on this machine' }

# The scan (an image-only page) and the /Rotate 90 page are built by the test itself with PDFium.
Get-ChildItem $out -Filter *.pdf | ForEach-Object { '{0,-20} {1,8:N0} bytes' -f $_.Name, $_.Length }
