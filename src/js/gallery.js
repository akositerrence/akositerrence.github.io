console.log("gallery.js loaded");

let photos = [];
let currentPhotoIndex = 0;
let msnry = null;
let lightboxLoadId = 0;
let galleryCards = [];
let galleryLayoutFrame = 0;

document.addEventListener("DOMContentLoaded", () => {
    const grid = document.querySelector(".project-gallery");
    if (!grid) {
        console.warn(".project-gallery element not found");
        return;
    }

    loadGallery(grid);
});

async function loadGallery(grid) {
    try {
        const response = await fetch("./photos.json");
        if (!response.ok) {
            throw new Error("Could not load photos.json");
        }
        photos = await response.json();
        if (!Array.isArray(photos)) {
            throw new Error("photos.json must be an array");
        }

        galleryCards = photos.map(createPhotoCard);
        const fragment = document.createDocumentFragment();
        galleryCards.forEach(entry => fragment.appendChild(entry.card));
        grid.appendChild(fragment);
        createLightbox();

        initMasonry(grid);
        revealGalleryGrid(grid);

        const viewportHeight = window.innerHeight;
        let eagerCount = 0;
        galleryCards.forEach(entry => {
            const bounds = entry.card.getBoundingClientRect();
            const inViewport = bounds.top < viewportHeight && bounds.bottom > 0;
            const priority = inViewport && eagerCount++ < 3 ? "high" : "auto";
            loadThumbnail(entry, priority, inViewport ? "eager" : "lazy");
        });
    } catch (error) {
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
    const date = cleanText(photo.date);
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
    button.addEventListener("click", () => {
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
        const settle = () => {
            if (settled) {
                return;
            }
            settled = true;
            entry.img.removeEventListener("load", settle);
            entry.img.removeEventListener("error", settle);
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
    img.src = "";
    img.alt = "";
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
    const fullImg = new Image();

    const revealPhoto = (src) => {
        if (loadId !== lightboxLoadId) {
            return;
        }

        applyPhotoContrast(img, photo);
        img.src = src;
        img.alt = photo.alt || photoDetails || "gallery photo";
        date.textContent = String(photo.date || "");
        location.textContent = String(photo.location || "");
    };

    revealPhoto(getThumbnailSrc(photo.src));
    if (onReady) {
        onReady();
    }

    fullImg.onload = () => {
        revealPhoto(photo.src);
    };
    fullImg.onerror = () => {
        revealPhoto(getThumbnailSrc(photo.src));
    };
    fullImg.src = photo.src;
}

function applyPhotoContrast(img, photo) {
    if (Number.isFinite(photo.contrast) && photo.contrast >= 0) {
        img.style.setProperty("--gallery-photo-contrast", String(photo.contrast));
    } else {
        img.style.removeProperty("--gallery-photo-contrast");
    }
}

function getPhotoDetails(photo) {
    return [photo.location, photo.date].filter(Boolean).join(" · ");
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
