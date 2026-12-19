# Load check: 20 reports at the same moment, 4 at once, 2026-12-19

The model is simulated: it answers after the times measured on the photo set and gives up
at the deadline, as the real adapter does. The HTTP app, the checks and the resizing of a
6-megapixel photo per report are real. No network.

Machine: 1 processor(s), 1968 MB of memory. Resizing one photo
alone took 445 ms here. Photo work is processor work, so these times depend on the machine.

| Measure | Result |
| ------- | ------ |
| Answered with 200 | 11 of 20 |
| Other statuses | 8 x 503, 1 x 504 |
| Most model calls open at once | 4 (limit 4) |
| Time to answer, P50 | 14368 ms |
| Time to answer, P95 | 14945 ms |
| Time to answer, slowest | 17152 ms (deadline 17000 ms) |
| Peak memory of the process | 269 MB |
