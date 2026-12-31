let photos = [];
let cachedPhotos = null;
let currentPhotoIndex = 0;
let msnry = null;
let lightboxLoadId = 0;
let galleryCards = [];
let galleryLayoutFrame = 0;
let galleryLoadId = 0;
let galleryRequest = null;
let mountedGallery = null;
const fullPhotoLoads = new Map();
const pendingPhotoLoads = new Map();

function loadFullPhoto(photo) {
    const src = new URL(photo.src, new URL("/gallery/", window.location.origin)).href;
    if (pendingPhotoLoads.has(src)) return pendingPhotoLoads.get(src);
    if (fullPhotoLoads.has(src)) {
        const cached = fullPhotoLoads.get(src);
        fullPhotoLoads.delete(src);
        fullPhotoLoads.set(src, cached);
        return cached;
    }
    const image = new Image();
    image.decoding = "async";
    const ready = new Promise((resolve, reject) => {
        image.onload = async () => {
            try {
                await image.decode();
                resolve(image);
            } catch (error) { reject(error); }
        };
        image.onerror = () => reject(new Error("Photo could not be loaded"));
        image.src = src;
    });
    pendingPhotoLoads.set(src, ready);
    ready.then(() => {
        pendingPhotoLoads.delete(src);
        fullPhotoLoads.set(src, ready);
        // Pending requests remain deduplicated independently of this LRU cache.
        if (fullPhotoLoads.size > 5) fullPhotoLoads.delete(fullPhotoLoads.keys().next().value);
    }, () => pendingPhotoLoads.delete(src));
    return ready;
}

function preloadPhoto(photo) {
    if (!photo || navigator.connection?.saveData ||
        ["slow-2g", "2g"].includes(navigator.connection?.effectiveType)) return;
    return loadFullPhoto(photo).catch(() => {});
}

async function preloadNeighbors(index, loadId) {
    const seen = new Set([photos[index]?.src]);
    for (const offset of [1, -1, 2, -2]) {
        if (loadId !== lightboxLoadId || !photos.length) return;
        const photo = photos[(index + offset + photos.length) % photos.length];
        if (seen.has(photo.src)) continue;
        seen.add(photo.src);
        await preloadPhoto(photo);
    }
}

function unmountGallery() {
    galleryLoadId++;
    galleryRequest?.abort();
    galleryRequest = null;
    closeLightbox();
    if (galleryLayoutFrame) window.cancelAnimationFrame(galleryLayoutFrame);
    galleryLayoutFrame = 0;
    msnry?.destroy();
    msnry = null;
    mountedGallery = null;
    galleryCards = [];
    photos = [];
}

function mountGallery(grid) {
    if (!grid || grid === mountedGallery) return;
    unmountGallery();
    mountedGallery = grid;
    grid.replaceChildren();
    resetGalleryMasonryStyles(grid);
    return loadGallery(grid);
}

window.galleryPage = {
    mount: mountGallery,
    unmount: unmountGallery,
    enhance: () => {
        if (mountedGallery?.isConnected && galleryCards.length && !msnry) {
            initMasonry(mountedGallery);
        }
    }
};

function startGallery() {
    const grid = document.querySelector(".project-gallery");
    if (document.body.classList.contains("page-gallery")) mountGallery(grid);
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startGallery, { once: true });
} else {
    startGallery();
}

async function loadGallery(grid) {
    const loadId = ++galleryLoadId;
    try {
        if (!cachedPhotos) {
            galleryRequest = new AbortController();
            const response = await fetch("/gallery/photos.json", { signal: galleryRequest.signal });
            if (!response.ok) {
                throw new Error("Could not load photos.json");
            }
            const loadedPhotos = await response.json();
            if (loadId !== galleryLoadId || !grid.isConnected) return;
            if (!Array.isArray(loadedPhotos)) {
                throw new Error("photos.json must be an array");
            }
            cachedPhotos = loadedPhotos;
            galleryRequest = null;
        }
        if (loadId !== galleryLoadId || !grid.isConnected) return;
        photos = cachedPhotos;

        galleryCards = photos.map(createPhotoCard);
        const fragment = document.createDocumentFragment();
        galleryCards.forEach(entry => fragment.appendChild(entry.card));
        grid.appendChild(fragment);
        createLightbox();

        initMasonry(grid);
        // Sequence visible cards by their laid-out position, including Masonry
        // and the CSS fallback. Offscreen cards need no initial reveal delay.
        const positions = galleryCards.map(entry => ({
            entry,
            bounds: entry.card.getBoundingClientRect()
        }));
        positions.filter(({ bounds }) => bounds.top < window.innerHeight && bounds.bottom > 0)
            .sort((a, b) => a.bounds.top - b.bounds.top || a.bounds.left - b.bounds.left)
            .forEach(({ entry }, index) => {
                entry.card.style.setProperty("--gallery-reveal-delay", `${index * 100}ms`);
            });
        revealGalleryGrid(grid);

        const viewportHeight = window.innerHeight;
        let eagerCount = 0;
        const visible = [];
        positions.forEach(({ entry, bounds }) => {
            const inViewport = bounds.top < viewportHeight && bounds.bottom > 0;
            const priority = inViewport && eagerCount++ < 3 ? "high" : "auto";
            const ready = loadThumbnail(entry, priority, inViewport ? "eager" : "lazy");
            if (inViewport) {
                visible.push({ entry, ready });
            } else {
                ready.then(() => {
                    if (loadId === galleryLoadId && entry.card.isConnected) {
                        entry.card.classList.add("gallery-card-ready");
                    }
                });
            }
        });
        // Start the visible waterfall together so network completion order
        // cannot cause individual cards to pop into an already-finished fade.
        Promise.all(visible.map(({ ready }) => ready)).then(() => {
            if (loadId !== galleryLoadId || !grid.isConnected) return;
            visible.forEach(({ entry }) => entry.card.classList.add("gallery-card-ready"));
        });
    } catch (error) {
        if (error.name === "AbortError" || loadId !== galleryLoadId || !grid.isConnected) return;
        console.error("Gallery failed to load:", error);
        showGalleryError(grid);
        initMasonry(grid);
        revealGalleryGrid(grid);
    }
}

function createPhotoCard(photo, index) {
    const card = document.createElement("div");
    card.className = "gallery-instance brick";
    const thumbSrc = getThumbnailSrc(photo.src);
    const location = cleanText(photo.location);
    const date = cleanText(getPhotoDate(photo));
    const alt = cleanText(photo.alt || getPhotoDetails(photo) || "gallery photo");
    const width = photo.width;
    const height = photo.height;
    const hasDimensions = Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0;
    const dimensions = hasDimensions ? ` width="${width}" height="${height}"` : "";

    card.innerHTML = `
        <button class="instance-title gallery-photo-button" type="button">
            <img class="gallery-img-loading" alt="${alt}"${dimensions}>
            <div class="instance-title-group">
                ${location ? `<div class="project-img-title-affiliation gallery-hover-location">${location}</div>` : ""}
                ${date ? `<div class="project-img-title-affiliation gallery-hover-date">${date}</div>` : ""}
            </div>
        </button>
    `;
    const img = card.querySelector("img");
    applyPhotoContrast(img, photo);
    if (hasDimensions) {
        img.style.aspectRatio = `${width} / ${height}`;
    }

    const button = card.querySelector(".gallery-photo-button");
    let hoverTimer = 0;
    button.addEventListener("pointerenter", () => {
        if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
            window.clearTimeout(hoverTimer);
            hoverTimer = window.setTimeout(() => {
                if (card.isConnected && button.matches(":hover")) preloadPhoto(photo);
            }, 150);
        }
    });
    button.addEventListener("pointerleave", () => window.clearTimeout(hoverTimer));
    button.addEventListener("focus", () => {
        if (button.matches(":focus-visible")) preloadPhoto(photo);
    });
    button.addEventListener("click", () => {
        window.clearTimeout(hoverTimer);
        openLightbox(index);
    });

    return {
        card,
        img,
        index,
        thumbSrc,
        width,
        height,
        hasDimensions,
        loadPromise: null
    };
}

function loadThumbnail(entry, priority = "auto", loading = "lazy") {
    if (entry.loadPromise) {
        return entry.loadPromise;
    }

    entry.img.loading = loading;
    entry.img.decoding = "async";
    entry.img.fetchPriority = priority;
    entry.loadPromise = new Promise(resolve => {
        let settled = false;
        const settle = async () => {
            if (settled) {
                return;
            }
            settled = true;
            entry.img.removeEventListener("load", settle);
            entry.img.removeEventListener("error", settle);
            if (entry.img.naturalWidth > 0) {
                try { await entry.img.decode(); } catch (_) {
                    // A failed decode must not block the rest of the waterfall.
                }
            }
            if (entry.img.naturalWidth > 0) {
                entry.img.style.removeProperty("height");
            }
            entry.img.classList.add("gallery-img-loaded");
            if (entry.card.isConnected) {
                requestGalleryLayout();
            }
            resolve();
        };

        entry.img.addEventListener("load", settle, { once: true });
        entry.img.addEventListener("error", settle, { once: true });
        entry.img.src = entry.thumbSrc;

        if (entry.img.complete) {
            settle();
        }
    });

    return entry.loadPromise;
}

function initMasonry(grid) {
    grid.classList.remove("feed-masonry-enhanced");

    if (typeof window.Masonry !== "function") {
        console.warn(
            "Masonry is unavailable; using the gallery fallback layout."
        );
        resetGalleryMasonryStyles(grid);
        return false;
    }

    let masonry = null;

    try {
        masonry = new window.Masonry(grid, {
            itemSelector: ".brick",
            columnWidth: ".brick",
            gutter: 0,
            percentPosition: true,
            transitionDuration: 0
        });

        msnry = masonry;
        grid.classList.add("feed-masonry-enhanced");

        return true;
    } catch (error) {
        console.error(
            "Gallery Masonry initialization failed; using the fallback layout:",
            error
        );

        if (masonry && typeof masonry.destroy === "function") {
            try {
                masonry.destroy();
            } catch (destroyError) {
                console.warn(
                    "Could not fully destroy the partial gallery layout:",
                    destroyError
                );
            }
        }

        msnry = null;
        resetGalleryMasonryStyles(grid);
        return false;
    }
}

function revealGalleryGrid(grid) {
    grid.classList.remove("gallery-loading");
    grid.classList.add("gallery-ready");
}

function requestGalleryLayout() {
    if (!msnry || galleryLayoutFrame) {
        return;
    }
    galleryLayoutFrame = window.requestAnimationFrame(() => {
        galleryLayoutFrame = 0;
        msnry?.layout();
    });
}

function resetGalleryMasonryStyles(grid) {
    grid.classList.remove("feed-masonry-enhanced");
    grid.style.removeProperty("height");
    grid.style.removeProperty("position");

    grid.querySelectorAll(".brick").forEach(item => {
        item.style.removeProperty("bottom");
        item.style.removeProperty("left");
        item.style.removeProperty("position");
        item.style.removeProperty("right");
        item.style.removeProperty("top");
        item.style.removeProperty("transform");
    });
}

function showGalleryError(grid) {
    if (grid.querySelector(".gallery-load-error")) {
        return;
    }

    const message = document.createElement("p");
    message.className = "gallery-load-error standard-text brick";
    message.textContent = "Photos could not be loaded.";
    grid.appendChild(message);
}

function createLightbox() {
    if (document.querySelector(".gallery-lightbox")) {
        return;
    }
    const lightbox = document.createElement("div");
    lightbox.className = "gallery-lightbox";
    lightbox.innerHTML = `
        <button class="gallery-lightbox-arrow gallery-lightbox-prev" type="button">‹</button>
        <button class="gallery-lightbox-arrow gallery-lightbox-next" type="button">›</button>
        <div class="gallery-lightbox-date"></div>
        <button class="gallery-lightbox-close" type="button">Close</button>
        <div class="gallery-lightbox-content">
            <span class="gallery-lightbox-status" role="status" hidden></span>
            <img class="gallery-lightbox-img" src="" alt="">
        </div>
        <div class="gallery-lightbox-info">
            <div class="gallery-lightbox-location"></div>
        </div>
    `;
    document.body.appendChild(lightbox);
    lightbox.addEventListener("click", event => {
        if (event.target === lightbox) {
            closeLightbox();
        }
    });
    lightbox.querySelector(".gallery-lightbox-close").addEventListener("click", closeLightbox);
    lightbox.querySelector(".gallery-lightbox-prev").addEventListener("click", showPreviousPhoto);
    lightbox.querySelector(".gallery-lightbox-next").addEventListener("click", showNextPhoto);
    document.addEventListener("keydown", event => {
        if (!lightbox.classList.contains("open")) {
            return;
        }
        if (event.key === "Escape") {
            closeLightbox();
        }
        if (event.key === "ArrowLeft") {
            showPreviousPhoto();
        }
        if (event.key === "ArrowRight") {
            showNextPhoto();
        }
    });
}

function openLightbox(index) {
    currentPhotoIndex = index;
    const lightbox = document.querySelector(".gallery-lightbox");
    updateLightboxPhoto(() => {
        lightbox.classList.add("open");
        document.body.classList.add("gallery-lightbox-open");
    });
}

function closeLightbox() {
    lightboxLoadId++;
    const lightbox = document.querySelector(".gallery-lightbox");
    if (!lightbox) {
        return;
    }
    lightbox.classList.remove("open");
    document.body.classList.remove("gallery-lightbox-open");
    const img = lightbox.querySelector(".gallery-lightbox-img");
    img.getAnimations().forEach(animation => animation.cancel());
    const placeholder = img.cloneNode(false);
    placeholder.removeAttribute("src");
    placeholder.alt = "";
    img.replaceWith(placeholder);
}

function showPreviousPhoto() {
    if (!photos.length) {
        return;
    }
    currentPhotoIndex = currentPhotoIndex - 1;
    if (currentPhotoIndex < 0) {
        currentPhotoIndex = photos.length - 1;
    }
    updateLightboxPhoto();
}

function showNextPhoto() {
    if (!photos.length) {
        return;
    }
    currentPhotoIndex = currentPhotoIndex + 1;
    if (currentPhotoIndex >= photos.length) {
        currentPhotoIndex = 0;
    }
    updateLightboxPhoto();
}

function updateLightboxPhoto(onReady) {
    const photo = photos[currentPhotoIndex];
    const lightbox = document.querySelector(".gallery-lightbox");
    if (!photo || !lightbox) {
        return;
    }

    const img = lightbox.querySelector(".gallery-lightbox-img");
    const date = lightbox.querySelector(".gallery-lightbox-date");
    const location = lightbox.querySelector(".gallery-lightbox-location");
    if (!img || !date || !location) {
        return;
    }

    const photoDetails = getPhotoDetails(photo);
    const loadId = ++lightboxLoadId;
    const status = lightbox.querySelector(".gallery-lightbox-status");
    const nextImg = img.cloneNode(false);
    nextImg.removeAttribute("src");
    nextImg.style.visibility = "visible";

    if (Number.isFinite(photo.width) && photo.width > 0 &&
        Number.isFinite(photo.height) && photo.height > 0) {
        nextImg.style.setProperty("--lightbox-photo-width", `${photo.width}px`);
        nextImg.style.setProperty("--lightbox-photo-ratio", photo.width / photo.height);
    } else {
        nextImg.style.removeProperty("--lightbox-photo-width");
        nextImg.style.removeProperty("--lightbox-photo-ratio");
    }

    nextImg.alt = photo.alt || photoDetails || "gallery photo";
    applyPhotoContrast(nextImg, photo);
    status.textContent = "Loading...";
    status.hidden = true;
    lightbox.setAttribute("aria-busy", "true");
    if (onReady) {
        // Reserve the first photo's space, but retain the current image and
        // dimensions when navigating within an already-open lightbox.
        img.style.cssText = nextImg.style.cssText;
        img.style.visibility = "hidden";
        date.textContent = getPhotoDate(photo);
        location.textContent = String(photo.location || "");
        onReady();
    }

    // Keep instant opens free of a loader flash. Once we show the loader,
    // always fade the image, including cached images awaiting decode.
    let showedLoading = false;
    const loadingTimer = window.setTimeout(() => {
        if (loadId !== lightboxLoadId) return;
        showedLoading = true;
        status.hidden = false;
    }, 300);
    loadFullPhoto(photo).then(loadedImg => {
        if (loadId !== lightboxLoadId) return;
        window.clearTimeout(loadingTimer);
        // Display the actual decoded element rather than preparing a second
        // image for the same URL. Keep its cached identity on later visits.
        loadedImg.className = nextImg.className;
        loadedImg.style.cssText = nextImg.style.cssText;
        loadedImg.alt = nextImg.alt;
        img.getAnimations().forEach(animation => animation.cancel());
        loadedImg.getAnimations().forEach(animation => animation.cancel());
        if (img !== loadedImg) img.replaceWith(loadedImg);
        date.textContent = getPhotoDate(photo);
        location.textContent = String(photo.location || "");
        if (showedLoading && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            loadedImg.animate([{ opacity: 0 }, { opacity: 1 }], {
                duration: 800,
                easing: "ease-out"
            });
        }
        status.hidden = true;
        lightbox.setAttribute("aria-busy", "false");
        preloadNeighbors(currentPhotoIndex, loadId);
    }).catch(() => {
        if (loadId !== lightboxLoadId) return;
        status.textContent = "Photo could not load. Try reopening it.";
        status.hidden = false;
        lightbox.setAttribute("aria-busy", "false");
    }).finally(() => window.clearTimeout(loadingTimer));
}

function applyPhotoContrast(img, photo) {
    if (Number.isFinite(photo.contrast) && photo.contrast >= 0) {
        img.style.setProperty("--gallery-photo-contrast", String(photo.contrast));
    } else {
        img.style.removeProperty("--gallery-photo-contrast");
    }
}

function getPhotoDetails(photo) {
    return [photo.location, getPhotoDate(photo)].filter(Boolean).join(" · ");
}

function getPhotoDate(photo) {
    return String(photo.date || "").replaceAll("·", "/");
}

function getThumbnailSrc(src) {
    return String(src ?? "").replace("./photos/", "./thumbnail_photos/");
}

function cleanText(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}
