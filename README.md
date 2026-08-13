# Earth–Sun–Moon 3D Interactive Visualization

Educational browser app that shows **why eclipses don’t happen every month**: the Moon’s orbit is tilted **5.14°** to the ecliptic, so its shadow usually misses Earth.

## Run locally

Serve the folder with any static server (ES modules require HTTP):

```bash
cd earth-sun-moon
python3 -m http.server 8080
# open http://localhost:8080
```

Or:

```bash
npx serve .
```

## Features

- **Physics**: Keplerian Earth orbit + truncated Meeus lunar theory (arcminute-level)
- **Dual scale**: exaggerated “visible” scale (default) vs true scale
- **Shadow cones**: umbra / penumbra from the Moon
- **Planes & nodes**: ecliptic + Moon orbital plane + ascending/descending nodes
- **Cameras**: free space, system overview, Earth surface (lat/lon + cities), Moon surface, follow shadow
- **Time**: play/pause, continuous speed, date jump, next/prev eclipse search
- **Guided scenarios**: total solar, why no eclipse, lunar, annular, season, Saros
- **2D schematic** + live data overlay + eclipse likelihood meter

## Stack

- Three.js (WebGL) via CDN import map
- Vanilla ES modules — no build step

## Notes

Eclipse dates are approximate (educational accuracy). For catalog-grade times use NASA’s Five Millennium Canon or JPL Horizons.
