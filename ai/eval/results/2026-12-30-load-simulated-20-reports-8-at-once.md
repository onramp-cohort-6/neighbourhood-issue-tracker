# Load check: 20 reports at the same moment, 8 at once, 2026-12-30

The model is simulated: it answers after the times measured on the photo set and gives up
at the deadline, as the real adapter does. The HTTP app, the checks and the download and
resizing of a 6-megapixel photo per report, each its own, are real. Nothing leaves this machine.
A resized photo is kept for 300 s (PHOTO_REUSE_SECONDS).

Machine: 1 processor(s), 1968 MB of memory. Resizing one photo
alone took 688 ms here. Photo work is processor work, so these times depend on the machine.

| Measure | Result |
| ------- | ------ |
| Answered with 200 | 19 of 20 |
| Other statuses | 1 x 504 |
| Most model calls open at once | 8 (limit 8) |
| Time to answer, P50 | 10843 ms |
| Time to answer, P95 | 16880 ms |
| Time to answer, slowest | 17215 ms (deadline 17000 ms) |
| Peak memory of the process | 356 MB |
| One photo alone, first time | 439 ms |
| The same photo asked for again | 0 ms |
