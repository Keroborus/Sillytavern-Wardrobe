# Wardrobe

A closet and outfit designer for SillyTavern. Save each character's clothing style and outfits, have a model design a new look on request, and put it on a character in [Tracker Enhanced](https://github.com/luisbrandao/SillyTavern-Tracker) with one click.

## What it does

- **Clothing styles:** describe once what a character tends to wear. It's saved and used every time you ask for an outfit.
- **Make an outfit:** say what you need ("a winter feast", "jacket off, hair up"), or leave it blank for something that fits. The model can match the tracker's time, place and weather, start from what the character has on, or read the last message. The result lands in an editable box, so you check it before anyone wears it.
- **Wear it now:** puts the outfit and grooming on the character in the latest tracker. Characters who aren't in the scene wear it when they next appear. Swiping or regenerating that message keeps the change.
- **Closet:** saved outfits per character, each with Wear, Edit and Delete. An outfit named `Default` is put on the first time that character appears in a chat (when Wardrobe holds outfits; see below).

## Requirements

- SillyTavern with the Connection Manager (for the model that designs outfits).
- **Tracker Enhanced**, with tracker fields named `Outfit` and `Grooming` inside a per-character group (For-Each-Object). Wardrobe finds them by name.
- Optional: Yggdrasil. The window uses its colors and fonts when they're there, and SillyTavern's theme otherwise.

## Install

Extensions → Install extension → paste this repository's URL. Or clone it into `public/scripts/extensions/third-party/`.

## Using it

Open Wardrobe from the wand menu, with `/wardrobe` or `/wardrobe Loki`, from the "Open Wardrobe" button in its Extensions panel, or from a Yggdrasil rail button (pick its wand entry or its settings entry). Other extensions can call `window.Wardrobe.open(name)`.

The window opens pulled out beside the chat, like Living World, Dossier and Lorekeeper. Drag it by the top bar, resize it from the corner, or expand it to full screen; it remembers its size and position.

- **Sidebar:** time, place and weather from the tracker, then people **in the scene**, people **in the closet** (saved but not present), and **Someone else** for anyone new.
- **Each person:** *Wearing now* (edit and wear, or save to the closet), *Make an outfit*, and *Closet*.
- **Settings:** who writes outfits, the model for new outfits, and where things are kept.

## Where things are saved

| What | Where |
| --- | --- |
| Clothing styles | `~ Wardrobe` lorebook, one entry per character (`Loki`) |
| Saved outfits | `~ Wardrobe` lorebook, `Loki · Winter Feast` (a `Grooming:` line, then an `Outfit:` line) |
| What someone has on | The chat's tracker, plus a note in the chat's metadata so swipes keep it |
| Window and model choice | SillyTavern settings (`extension_settings.wardrobe`) |

The lorebook's entries are **disabled on purpose**. The story model already gets outfits through the tracker, so enabling them would send the same text twice. Wardrobe reads them either way, and you can edit them in World Info like any lorebook.

## Who writes outfits

By default the **tracker model** keeps writing outfits and notices changes in the story (a bath, a change of clothes). Wardrobe is then your closet for picking or designing a look by hand.

Under Settings you can instead tick a cast group (Main cast, Supporting cast) so **Wardrobe holds** their outfits: the tracker stops writing them and carries them forward untouched, and they only change when you wear something new here. This saves tracker tokens but misses clothing changes the story makes, so it suits slow-moving stories.

Holding outfits needs a small hook in Tracker Enhanced's `src/generation.js`: it calls `globalThis.WardrobeTracker.dress(tracker, mesNum)` on each new tracker, and `globalThis.WardrobeTracker.stripHanded(lastKnown)` before building the tracker request. Without the hook, everything except holding outfits works.

## Notes

- Characters under 18 never get underwear in a designed outfit.
- Names are matched loosely: "Loki" and "Loki Laufeyson" are the same person.
- [Chapters](https://github.com/Keroborus/Sillytavern-Chapters) carries what everyone has on into the next chapter.
