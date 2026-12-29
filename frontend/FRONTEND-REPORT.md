# Baladi Frontend Report

**Status:** connected to the backend API. The demo data, demo accounts and browser-only storage of the prototype are gone. How it works and how to run it: [README.md](README.md).

## What follows the API instead of the prototype

| Subject | Prototype | Now |
| --- | --- | --- |
| Photo | Optional | Required, 1 to 3: the category is recognised from it |
| Title and category | Written by the resident | Set from the photo; staff can correct the category |
| Place | Street name and optional pin | A pin on the map |
| Municipality | Chosen by the resident | Found from the pin |
| Description and resident photos | Public | Only the municipality sees them |
| Weekly emails | A form that saved an address | Removed: the API does not send them |
| Categories | 6 | The 12 of the API |

## Not done

See "Not built yet" in the README.
