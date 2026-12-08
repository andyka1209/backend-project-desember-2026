$p = "c:\Users\panin\project\swimease-backend\fron-end-admin\lib\shared\widgets\app_data_widgets.dart"
$c = [System.IO.File]::ReadAllText($p)

$startMarker = "class AppBottomNav extends StatelessWidget {"
$idx = $c.IndexOf($startMarker)
if ($idx -lt 0) { Write-Output "MISS AppBottomNav"; exit 1 }

$head = $c.Substring(0, $idx)

$tail = @'
class AppBottomNav extends StatelessWidget {
  const AppBottomNav({
    super.key,
    required this.items,
    required this.currentIndex,
    required this.onTap,
  });
  final List<AppNavItem> items;
  final int currentIndex;
  final ValueChanged<int> onTap;
  static const _duration = Duration(milliseconds: 320);
  @override
  Widget build(BuildContext context) {
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
        child: Container(
          padding: const EdgeInsets.all(8),
          decoration: BoxDecoration(
            color: Colors.white.withValues(alpha: 0.95),
            borderRadius: BorderRadius.circular(32),
            border: Border.all(color: Colors.white),
            boxShadow: const [
              BoxShadow(
                color: Color(0x261F7AE8),
                blurRadius: 28,
                offset: Offset(0, 10),
              ),
            ],
          ),
          child: LayoutBuilder(
            builder: (context, constraints) {
              final slot = constraints.maxWidth / items.length;
              // Posisi pill aktif dihitung dari indeks tab, lalu digeser
              // dengan AnimatedAlign supaya perpindahannya terasa mengalir.
              final alignment = items.length == 1
                  ? Alignment.center
                  : Alignment(
                      -1 + (2 * currentIndex) / (items.length - 1),
                      0,
                    );
              return Stack(
                children: [
                  AnimatedAlign(
                    duration: _duration,
                    curve: Curves.easeOutCubic,
                    alignment: alignment,
                    child: Container(
                      width: slot,
                      height: 48,
                      margin: const EdgeInsets.symmetric(horizontal: 2),
                      decoration: BoxDecoration(
                        gradient: AppColors.brandGradient,
                        borderRadius: BorderRadius.circular(24),
                        boxShadow: [
                          BoxShadow(
                            color: AppColors.accent.withValues(alpha: 0.35),
                            blurRadius: 14,
                            offset: const Offset(0, 5),
                          ),
                        ],
                      ),
                    ),
                  ),
                  Row(
                    children: [
                      for (var i = 0; i < items.length; i++)
                        Expanded(
                          child: _NavItem(
                            item: items[i],
                            selected: i == currentIndex,
                            duration: _duration,
                            onTap: () => onTap(i),
                          ),
                        ),
                    ],
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}
class _NavItem extends StatelessWidget {
  const _NavItem({
    required this.item,
    required this.selected,
    required this.duration,
    required this.onTap,
  });
  final AppNavItem item;
  final bool selected;
  final Duration duration;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      selected: selected,
      label: item.label,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: SizedBox(
          height: 48,
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              // Ikon sedikit membesar saat tab terpilih.
              AnimatedScale(
                scale: selected ? 1.06 : 1,
                duration: duration,
                curve: Curves.easeOutCubic,
                child: AnimatedSwitcher(
                  duration: duration,
                  child: Icon(
                    selected ? (item.selectedIcon ?? item.icon) : item.icon,
                    key: ValueKey<bool>(selected),
                    size: 22,
                    color: selected ? Colors.white : AppColors.textSecondary,
                  ),
                ),
              ),
              // Label hanya muncul pada tab aktif, melebar dengan halus.
              AnimatedSize(
                duration: duration,
                curve: Curves.easeOutCubic,
                child: selected
                    ? Padding(
                        padding: const EdgeInsets.only(left: 6),
                        child: Text(
                          item.label,
                          maxLines: 1,
                          softWrap: false,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w700,
                            color: Colors.white,
                          ),
                        ),
                      )
                    : const SizedBox.shrink(),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
'@

$tail = $tail -replace "`r`n", "`n"
[System.IO.File]::WriteAllText($p, $head + $tail)
Write-Output "PATCHED NAV"
