# Look and feel

The look follows [Dub](https://dub.co/), as described in the [Refero style guide](https://styles.refero.design/style/b0d80806-b724-4ed1-a1d1-074edd3c9bc9): white surfaces held by thin grey lines, one typeface, black for the main action, blue for links and what is active, and small tinted pills for states. All values are tokens in `src/app/globals.css`; components use the tokens, never a colour of their own.

| Part | Rule |
|---|---|
| Type | Inter, self-hosted, weights 400, 500 and 600. It has the Macedonian letters. Body 14 px at a desk and 16 px on phones; page title 28 and 24 px. Times and numbers have figures of equal width. |
| Colour | Text `ink` and `soft`; lines `line`; side menu, hover and what cannot be changed `floor`. `blue` only for links, the chosen menu item and the event itself. |
| Corners | Inputs 6 px, buttons 8, cards 12, dialogs 16, tags round. No others. |
| Depth | Cards have a line, not a shadow. Only what lies above the page (dialogs, menus, messages) has one. |
| Buttons | One black button for the main action, outlined ones for the rest, plain text only for leaving something as it is. Red text for what removes. |
| States | Green accepted, yellow waiting, red declined and gear that is out of service, blue confirmed, grey cancelled. A plan is always a dashed outline and a promise is filled. Every colour comes with a word. |

Where the guide and the needs of the app differ:

- Inputs have a `#737373` line. It reaches the contrast of 3:1 that input borders need, and is quieter than the black one of the guide.
- The guide keeps its second typeface, Satoshi, for headings from 36 px. No heading here is that large, so everything is Inter, and headings are weight 500 with slightly tighter letters.
- On touch screens everything to tap is at least 44 px high (NFR-8), which is taller than Dub's own controls.
- Letters can be set to twice their size on a phone (NFR-9). So the space at the sides of cards and buttons never takes more than 5% of the width, and rows wrap.
- On paper the menu, buttons and filters are left out, the timeline and the month keep their colours, and long lists are printed whole (`@media print` in `globals.css`).

The app icons are drawn from the logo by `npx tsx scripts/make-icons.ts`. Emails use the same colours, written out in `src/messages/mail.ts`.
