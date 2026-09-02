$files = @(
    'src/firebaseConfig.js',
    'src/CloudDataLakeEngine.js',
    'src/SlotEngine.js',
    'src/TelemetryLogger.js',
    'src/MBTIPlayerAgent.js',
    'src/SimulationEngine.js',
    'src/ABTestingEngine.js',
    'src/ABChartRenderer.js',
    'src/ExecutiveEngine.js',
    'src/ExecutiveChartRenderer.js',
    'src/app.js'
)

$bundle = ""
foreach ($f in $files) {
    $content = [System.IO.File]::ReadAllText((Join-Path (Get-Location) $f))
    # Strip import statements
    $content = [regex]::Replace($content, "(?m)^import\s+.*?;?\r?\n", "")
    # Strip export keywords
    $content = [regex]::Replace($content, "export\s+class\s+", "class ")
    $content = [regex]::Replace($content, "export\s+const\s+", "const ")
    $content = [regex]::Replace($content, "export\s+let\s+", "let ")
    $content = [regex]::Replace($content, "export\s+function\s+", "function ")
    $content = [regex]::Replace($content, "export\s+async\s+function\s+", "async function ")
    $content = [regex]::Replace($content, "export\s+default\s+", "")
    $content = [regex]::Replace($content, "(?m)^export\s+\{[^}]*\};?\r?\n", "")
    $bundle += $content + "`n`n"
}

[System.IO.File]::WriteAllText((Join-Path (Get-Location) 'src/bundle.js'), $bundle, [System.Text.Encoding]::UTF8)
Write-Host "Bundle generated successfully!"
