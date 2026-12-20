# COSMOS

SCIENTIFIC → COSMOS. 3D solar system, Milky Way and large-scale structure; object profiles; learning
pathway; Investigation Centre; missions; knowledge map. Data is local (`src/renderer/src/cosmos/`), so
browsing makes no AI or network calls; JARVIS is only asked when you press an Ask button.

Planet and star textures: Solar System Scope (https://www.solarsystemscope.com/textures/), CC BY 4.0.
Moons and dwarf planets without a texture are plain shaded spheres. Orbits are circular approximations.
Curated values come from the model's knowledge of NASA/JPL/ESA/ESO references; they are not fetched live.

## Earth Weather

Every saved city (up to 12) is listed beside the globe and pinned on it; choosing one turns the globe to it. Data: Open-Meteo, refreshed every 10 minutes. Viewing a city never changes the home city, which also sets local time.

Place names: GeoNames (geonames.org), CC BY 4.0, built by scripts/build-places.py.
