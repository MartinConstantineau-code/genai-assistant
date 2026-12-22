import 'package:material_ui/material_ui.dart';

import '../../core/wellbeing/wellbeing_service.dart';

/// Journal streaks + mood history — everything computed on-device from
/// local logs. Empty states point at the journal template, which is how
/// entries start counting.
class WellbeingScreen extends StatefulWidget {
  const WellbeingScreen({super.key});

  @override
  State<WellbeingScreen> createState() => _WellbeingScreenState();
}

class _WellbeingScreenState extends State<WellbeingScreen> {
  int _streak = 0;
  int _totalDays = 0;
  double? _average;
  List<Map<String, dynamic>> _moods = [];
  bool _loading = true;

  static const _moodFaces = {1: '😞', 2: '😕', 3: '😐', 4: '🙂', 5: '😄'};

  @override
  void initState() {
    super.initState();
    Future.wait([
      WellbeingService.streak(),
      WellbeingService.totalJournalDays(),
      WellbeingService.averageMood(),
      WellbeingService.moods(),
    ]).then((r) {
      if (mounted) {
        setState(() {
          _streak = r[0] as int;
          _totalDays = r[1] as int;
          _average = r[2] as double?;
          _moods = (r[3] as List).cast<Map<String, dynamic>>();
          _loading = false;
        });
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Wellbeing')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Card(
                        child: Padding(
                          padding: const EdgeInsets.all(16),
                          child: Column(
                            children: [
                              Text(
                                '$_streak',
                                style: const TextStyle(
                                  fontSize: 32,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              Text(
                                _streak == 1
                                    ? 'day journal streak'
                                    : 'day journal streak',
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                    Expanded(
                      child: Card(
                        child: Padding(
                          padding: const EdgeInsets.all(16),
                          child: Column(
                            children: [
                              Text(
                                '$_totalDays',
                                style: const TextStyle(
                                  fontSize: 32,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              const Text('total journal days'),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
                if (_totalDays == 0)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 8),
                    child: Text(
                      'Start a Daily journal from the new-conversation '
                      'templates — each day you write counts toward the streak.',
                    ),
                  ),
                const SizedBox(height: 16),
                Row(
                  children: [
                    Text(
                      'Mood',
                      style: Theme.of(context).textTheme.titleSmall,
                    ),
                    const Spacer(),
                    if (_average != null)
                      Text(
                        '7-day average: ${_moodFaces[_average!.round()] ?? '😐'} '
                        '${_average!.toStringAsFixed(1)}',
                      ),
                  ],
                ),
                const SizedBox(height: 8),
                if (_moods.isEmpty)
                  const Text(
                    'No moods logged yet — tell Nova how you feel in a '
                    'journal conversation and it records them here.',
                  )
                else
                  for (final m in _moods)
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: Text(
                        _moodFaces[m['mood']] ?? '😐',
                        style: const TextStyle(fontSize: 22),
                      ),
                      title: Text(
                        (m['note'] as String? ?? '').isEmpty
                            ? 'Mood check-in'
                            : m['note'] as String,
                      ),
                      trailing: Text(
                        DateTime.fromMillisecondsSinceEpoch(
                          m['at'] as int? ?? 0,
                        ).toString().substring(0, 10),
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ),
              ],
            ),
    );
  }
}
