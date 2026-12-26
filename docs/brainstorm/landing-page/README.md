# DyeDrop / Object Studio

Approved landing page · 24 December 2026

Let someone recolor an object before asking them to understand Gaussian splats.

[Open the offline design review](index.html) after downloading the folder. Choose a view to inspect it at full size. The images record design intent and the interaction checklist describes the behavior.

[Desktop](desktop.webp) · [Phone](phone.webp) · [Trail runner](trail-runner.webp) · [Bottle](bottle.webp)

![Approved DyeDrop desktop view](desktop.webp)

## Design decisions

A shoe-only hero made the product feel specialized. Open on the pocket radio and offer the sneaker and bottle at equal prominence. Keep the generous warm paper, editorial type and large interactive object.

Make the color change the demonstration. Orbit, reveal the points, return to the surface, change a material and carry that exact object and color into Studio. The radio is an illustrative procedural preview. The other examples use the packaged scans.

Someone with their own object should understand the supported import path. Explain that capture or reconstruction happens separately and keep local files in the browser. Preserve the approved single-screen arrangement.

## Product integration

Use the existing Studio demo data for the bottle and sneaker and one shared definition for the radio. Respect the static Pages base path, asset URLs and existing viewer. Preserve the product and color query contract.

## Review checklist

- [x] Pick each object and change color. Rotate with drag and the keyboard. Toggle points and reset. Check the preview on a narrow phone and with reduced motion.
- [x] Open Studio from each selection, verify the product and color match, and test back navigation. Keep direct Studio access and existing links functional.
- [x] Try a local PLY or SPZ import and an unsupported file. Never imply an upload or reconstruction has occurred when it has not.
- [x] Check the approved desktop and phone views, keyboard focus, reduced motion and narrow layouts down to 320 px. Confirm links work on a fresh load and the console stays clean.

## Live source

The page ships as the front door of the static site in `apps/studio`:

- `src/landing/` holds the page, its styles and the 2D preview.
- `src/scene/radio.ts` is the only definition of the radio. The preview and Studio both read it.
- `src/links.ts` owns the links between the landing page and Studio, including older direct links.

Run `pnpm --filter @dyedrop/studio dev` and open `http://127.0.0.1:8742/`. `just check` covers the link contract and the radio. `just browser` builds the site and checks it under `/dyedrop/` at 1440, 390 and 320 px.

## Source history

Commit [`c3fc938`](https://github.com/ChristenJacquottet/dyedrop/tree/c3fc938a3ebc1b0e3abfaf45db32a73785df6db1/docs/brainstorm/landing-page) preserves the original editable React study in `prototype/`. Its components have since moved into the live source above. The desktop and phone captures are the visual reference. The source study uses independent motion and browser controls where needed. Product navigation, sample generation and final hosting paths belong to the application.
