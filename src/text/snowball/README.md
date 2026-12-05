# Snowball stemmers

JavaScript stemmers generated from the Snowball 3.2.1 sources (https://snowballstem.org/,
https://github.com/snowballstem/snowball) with `snowball <language>.sbl -js`, and the runtime
`javascript/base-stemmer.js`. BSD 3-Clause License, see `LICENSE`.

Changed after generating, so the code passes the Obsidian plugin checks; what the stemmers do is the same:

- labels that nothing jumps to were removed (`eslint --fix`, rule `no-unused-labels`);
- in `base-stemmer.js`, the slice check throws an error instead of calling `console.assert`.
