# Statale 34 a Cannobio

Webapp che legge il calendario delle chiusure notturne della S.S. 34 a Cannobio dal
[sito del Comune di Verbania](https://www.comune.verbania.it/Novita/Comunicati/S.S.-34-a-Cannobio-il-calendario-delle-aperture-e-delle-chiusure-notturne)
e segnala i cambiamenti.

- Webapp: https://sermar73-ux.github.io/ss34-cannobio/
- Controllore automatico: `.github/workflows/controlla.yml` (ogni 30 minuti) manda una notifica ntfy quando il calendario cambia.
