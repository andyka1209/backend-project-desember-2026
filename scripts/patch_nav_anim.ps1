$p = "c:\Users\panin\project\swimease-backend\fron-end-admin\lib\screens\home_screen.dart"
$c = Get-Content -Path $p -Raw
$nl = "`n"

$old1 = "  int _index = 0;" + $nl + "  final Set<int> _visited = {0};"
$new1 = "  int _index = 0;" + $nl + "  int _direction = 1;" + $nl + "  final Set<int> _visited = {0};"

$old2 = "  void _select(int i) => setState(() {" + $nl + "    _index = i;" + $nl + "    _visited.add(i);" + $nl + "  });"
$new2 = @'
  void _select(int i) {
    if (i == _index) return;
    setState(() {
      // Arah animasi mengikuti posisi tab: tab berikutnya meluncur dari kanan,
      // tab sebelumnya dari kiri.
      _direction = i > _index ? 1 : -1;
      _index = i;
      _visited.add(i);
    });
  }
'@

$old3 = @'
    final body = IndexedStack(
      index: _index,
      children: [
        for (var i = 0; i < _tabs.length; i++)
          _visited.contains(i) ? _page(i) : const SizedBox.shrink(),
      ],
    );
'@

$new3 = @'
    // Tab lama tetap hidup (state, scroll, isian form) di lapisan bawah,
    // tab baru meluncur + memudar masuk dari arah tab tujuan.
    final body = AnimatedSwitcher(
      duration: const Duration(milliseconds: 280),
      switchInCurve: Curves.easeOutCubic,
      switchOutCurve: Curves.easeInCubic,
      transitionBuilder: (child, animation) {
        final incoming = child.key == ValueKey<int>(_index);
        final begin = Offset(0.08 * (incoming ? _direction : -_direction), 0);
        return FadeTransition(
          opacity: animation,
          child: SlideTransition(
            position: Tween<Offset>(
              begin: begin,
              end: Offset.zero,
            ).animate(animation),
            child: child,
          ),
        );
      },
      child: KeyedSubtree(
        key: ValueKey<int>(_index),
        child: IndexedStack(
          index: _index,
          children: [
            for (var i = 0; i < _tabs.length; i++)
              _visited.contains(i) ? _page(i) : const SizedBox.shrink(),
          ],
        ),
      ),
    );
'@

$old3 = $old3 -replace "`r`n", "`n"
$new3 = $new3 -replace "`r`n", "`n"
$new2 = $new2 -replace "`r`n", "`n"

$ok = $true
if (-not $c.Contains($old1)) { Write-Output "MISS 1"; $ok = $false } else { $c = $c.Replace($old1, $new1) }
if (-not $c.Contains($old2)) { Write-Output "MISS 2"; $ok = $false } else { $c = $c.Replace($old2, $new2) }
if (-not $c.Contains($old3)) { Write-Output "MISS 3"; $ok = $false } else { $c = $c.Replace($old3, $new3) }

if ($ok) {
  [System.IO.File]::WriteAllText($p, $c)
  Write-Output "PATCHED"
}
