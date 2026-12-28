# kids-rpg-game
A kids RPG game. 

## Monster Lab

A page for making new monsters from drawings. It runs only on your own computer:

```bash
npm run lab
```

Add a drawing, name the monster, share out its stat points, pick or build its attacks, then
press **Fight!** to try it in the real battle screen. Practice fights never touch a saved game.
An attack you build can take the fire, leaf or lightning look.

- Starter monsters, when there are any, live in `lab/starters/`. The first seven are now in the
  game.
- Monsters you save go to `lab/drafts/`, which git ignores. Changing a starter saves your own copy.
- If the game's numbers change, a saved monster that no longer fits stays listed with what to fix.
- Drafts are not in the game, and the lab is left out of the production build.
- `npm run lab:check` checks the lab's types.
