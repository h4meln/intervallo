$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$photo=[Drawing.Image]::FromFile((Resolve-Path web/static/sala.jpg))
foreach ($entry in @(@('intervallo','Intervallo','La proiezione riprenderà tra poco.'),@('ripresa','Si torna in sala','Il film sta per ricominciare.'))) {
 $bitmap=New-Object Drawing.Bitmap(1280,720)
 $g=[Drawing.Graphics]::FromImage($bitmap)
 $g.DrawImage($photo,-80,0,1440,720)
 $shade=New-Object Drawing.SolidBrush([Drawing.Color]::FromArgb(160,8,16,15))
 $g.FillRectangle($shade,0,0,1280,720)
 $g.TextRenderingHint=[Drawing.Text.TextRenderingHint]::AntiAliasGridFit
 $title=New-Object Drawing.Font('Georgia',64)
 $subtitle=New-Object Drawing.Font('Segoe UI',23)
 $g.FillRectangle([Drawing.Brushes]::Wheat,84,370,96,4)
 $g.DrawString($entry[1],$title,[Drawing.Brushes]::FloralWhite,72,393)
 $g.DrawString($entry[2],$subtitle,[Drawing.Brushes]::FloralWhite,80,525)
 $bitmap.Save((Join-Path (Resolve-Path media) ($entry[0]+'.jpg')),[Drawing.Imaging.ImageFormat]::Jpeg)
 $g.Dispose();$bitmap.Dispose();$shade.Dispose();$title.Dispose();$subtitle.Dispose()
}
$photo.Dispose()
ffmpeg -v error -y -i web/static/sala.jpg -vf "scale=1920:-2,zoompan=z='min(zoom+0.00055,1.3)':d=432:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=960x540:fps=24" -frames:v 432 -c:v libx264 -preset fast -crf 23 -pix_fmt yuv420p -movflags +faststart media/sala.mp4