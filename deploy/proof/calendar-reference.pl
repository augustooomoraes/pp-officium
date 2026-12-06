use strict;
use warnings;
use DivinumOfficium::Date qw(getweek get_sday day_of_week leapyear);

# One entire Gregorian leap-year/weekday cycle. Easter is calculated for
# each actual year; its computus has a longer cycle.
for my $y (1800 .. 2199) {
  my @lengths = (31, 28 + leapyear($y), 31, 30, 31, 30, 31, 31, 30, 31, 30, 31);
  for my $m (1 .. 12) {
    for my $d (1 .. $lengths[$m - 1]) {
      print join("\t", $y, $m, $d, day_of_week($d,$m,$y), get_sday($m,$d,$y),
                 getweek($d,$m,$y,0,0), getweek($d,$m,$y,0,1)), "\n";
    }
  }
}
