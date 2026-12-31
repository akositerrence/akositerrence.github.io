(() => {
    const localPreview = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
    const navigationPaths = ["/", "/gallery/gallery.html"];
    if (localPreview) {
        navigationPaths.push("/ascents/ascents.html");
        document.querySelectorAll("[data-local-tab]").forEach(tab => {
            tab.hidden = false;
        });
        document.querySelectorAll("[data-local-ascents]").forEach(placeholder => {
            const link = document.createElement("a");
            link.href = "/ascents/ascents.html";
            link.textContent = placeholder.textContent;
            placeholder.replaceWith(link);
        });
    }
    const background = document.querySelector(".site-background");
    if (!background) return;

    const mobile = window.matchMedia("(max-width: 47.999rem)");
    const storageKey = "site-header-navigation";
    const pagePath = path => path === "/index.html" ? "/" : path;
    let currentPath = pagePath(window.location.pathname);
    let shell = null;
    let persistentTabs = null;
    const getTabs = () => persistentTabs || document.querySelector(
        document.body.classList.contains("page-home")
            ? mobile.matches ? ".home-tabs-mobile" : ".home-tabs-desktop"
            : ".gallery-tabs"
    );
    let main = document.querySelector(".main-container, .main-portfolio-container");
    const originalMinHeight = document.body.style.minHeight;
    let minimumHeight = 0;
    let restoration = null;
    let frame = 0;
    let navigationSequence = 0;
    let outgoingFade = null;
    const cancelOutgoingFade = () => {
        const fade = outgoingFade;
        outgoingFade = null;
        fade?.animations.forEach(animation => animation.cancel());
    };
    window.addEventListener("pageshow", cancelOutgoingFade);
    const pageCache = new Map();
    const pageRequests = new Map();
    const scriptLoads = new Map();
    const originalScrollRestoration = history.scrollRestoration;

    const capturePage = doc => {
        const content = doc.querySelector(".main-container, .main-portfolio-container");
        if (!content) throw new Error("Page content is missing");
        return {
            main: content.cloneNode(true),
            bodyClass: doc.body.className,
            title: doc.title
        };
    };

    const loadScript = src => {
        if (!scriptLoads.has(src)) {
            const promise = new Promise((resolve, reject) => {
                const script = document.createElement("script");
                script.src = src;
                script.onload = resolve;
                script.onerror = () => reject(new Error(`Could not load ${src}`));
                document.head.appendChild(script);
            });
            scriptLoads.set(src, promise);
            promise.catch(() => scriptLoads.delete(src));
        }
        return scriptLoads.get(src);
    };

    const loadPage = async url => {
        const path = pagePath(url.pathname);
        if (pageCache.has(path)) return pageCache.get(path);
        if (pageRequests.has(path)) return pageRequests.get(path);
        const request = (async () => {
            try {
                const response = await fetch(url.href);
                if (!response.ok) throw new Error(`Could not load ${path}`);
                const doc = new DOMParser().parseFromString(await response.text(), "text/html");
                const page = capturePage(doc);
                pageCache.set(path, page);
                return page;
            } finally {
                pageRequests.delete(path);
            }
        })();
        pageRequests.set(path, request);
        return request;
    };

    const updateTabs = () => {
        persistentTabs.querySelectorAll("a").forEach(link => {
            if (pagePath(new URL(link.href).pathname) === currentPath) {
                link.setAttribute("aria-current", "page");
            } else {
                link.removeAttribute("aria-current");
            }
        });
    };

    const initializeMobileShell = () => {
        if (shell || !mobile.matches || !main) return;
        const profile = main.querySelector(".title-container, .gallery-mobile-profile");
        const tabs = getTabs();
        if (!profile || !tabs) return;
        pageCache.set(currentPath, capturePage(document));
        shell = document.createElement("div");
        shell.className = "mobile-page-shell";
        main.before(shell);
        profile.classList.add("mobile-profile", "gallery-mobile-profile");
        tabs.classList.add("mobile-tabs");
        persistentTabs = tabs;
        main.classList.add("mobile-page-content");
        shell.append(profile, tabs, main);

        history.scrollRestoration = "manual";
    };

    const navigateMobile = async (url, historyEntry = null) => {
        const sequence = ++navigationSequence;
        const targetPath = pagePath(url.pathname);
        const page = await loadPage(url);
        let masonryReady = Promise.resolve();
        if (targetPath === "/gallery/gallery.html") {
            if (typeof window.Masonry !== "function") {
                masonryReady = loadScript("https://unpkg.com/masonry-layout@4/dist/masonry.pkgd.min.js").catch(() => {});
            }
            if (!window.galleryPage) await loadScript("/src/js/gallery.js?v=gallery-6");
        }
        if (sequence !== navigationSequence || !mobile.matches) return;

        const content = page.main.cloneNode(true);
        content.querySelector(".title-container, .gallery-mobile-profile")?.remove();
        content.querySelector(".home-tabs-mobile, .gallery-tabs")?.remove();
        content.classList.add("mobile-page-content");

        const position = persistentTabs.style.position;
        persistentTabs.style.position = "static";
        const headerTop = persistentTabs.getBoundingClientRect().top + window.scrollY;
        persistentTabs.style.position = position;
        // Preserve only the header's visibility, never a previous content
        // offset—even when returning through browser Back or Forward.
        const scroll = Math.min(window.scrollY, Math.ceil(headerTop));

        // Keep the current header and its scroll range alive throughout the
        // swap, including while the incoming gallery fetches its metadata.
        shell.style.minHeight = `${Math.ceil(window.innerHeight + Math.max(window.scrollY, scroll))}px`;
        window.galleryPage?.unmount();
        if (!historyEntry) {
            history.pushState({}, "", url.href);
        }
        currentPath = targetPath;
        document.body.className = page.bodyClass;
        document.title = page.title;
        main.replaceWith(content);
        main = content;
        updateTabs();
        window.scrollTo({ top: scroll, left: 0, behavior: "instant" });
        shell.style.minHeight = `${Math.ceil(window.innerHeight + scroll)}px`;
        prepareHomeLines();
        syncBackground();
        window.dispatchEvent(new Event("site:content-changed"));
        if (targetPath === "/gallery/gallery.html") {
            await window.galleryPage.mount(main.querySelector(".project-gallery"));
            masonryReady.then(() => {
                if (sequence === navigationSequence) window.galleryPage.enhance();
            });
        }
        if (sequence === navigationSequence) {
            window.dispatchEvent(new Event("site:content-changed"));
        }
    };

    try {
        const saved = JSON.parse(sessionStorage.getItem(storageKey));
        sessionStorage.removeItem(storageKey);
        const navigation = performance.getEntriesByType("navigation")[0];
        if (saved && saved.path === currentPath &&
            saved.mobile === mobile.matches &&
            Number.isFinite(saved.top) && saved.top >= 0 &&
            Date.now() - saved.time < 15000 &&
            (!navigation || navigation.type === "navigate")) {
            restoration = saved;
        }
    } catch (_) {
        // Navigation still works when browser storage is unavailable.
    }

    const clearMinimumHeight = () => {
        if (minimumHeight && main &&
            main.getBoundingClientRect().bottom + window.scrollY >= minimumHeight) {
            document.body.style.minHeight = originalMinHeight;
            minimumHeight = 0;
        }
    };

    const restorePosition = () => {
        const tabs = getTabs();
        if (!restoration || !tabs) return;

        // Measure its normal-flow position even if it is already sticky.
        const position = tabs.style.position;
        tabs.style.position = "static";
        const normalTop = tabs.getBoundingClientRect().top + window.scrollY;
        tabs.style.position = position;
        // Scroll offsets may round to whole pixels. Round up at the sticky
        // threshold so a fractional gap cannot appear above pinned tabs.
        const top = restoration.top <= 1
            ? Math.ceil(normalTop)
            : Math.max(0, normalTop - restoration.top);

        // Gallery metadata arrives asynchronously. Reserve enough scroll range
        // until its cards exist so the browser cannot clamp this to zero.
        minimumHeight = Math.ceil(window.innerHeight + top);
        document.body.style.minHeight = `${minimumHeight}px`;
        window.scrollTo({ top, left: 0, behavior: "instant" });
        clearMinimumHeight();
    };

    document.addEventListener("click", event => {
        const link = event.target.closest(".section-tabs a");
        if (!link || event.defaultPrevented || event.button !== 0 ||
            event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
            link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
        const url = new URL(link.href);
        const path = pagePath(url.pathname);
        if (url.origin !== window.location.origin ||
            !navigationPaths.includes(path) || url.hash) return;
        if (path === currentPath) {
            event.preventDefault();
            cancelOutgoingFade();
            navigationSequence++;
            return;
        }
        if (shell && mobile.matches) {
            event.preventDefault();
            navigateMobile(url).catch(() => window.location.assign(url.href));
            return;
        }
        try {
            sessionStorage.setItem(storageKey, JSON.stringify({
                path,
                mobile: mobile.matches,
                top: Math.max(0, getTabs().getBoundingClientRect().top),
                time: Date.now()
            }));
        } catch (_) {}
        if (!mobile.matches && navigationPaths.includes(currentPath) &&
            !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            event.preventDefault();
            if (outgoingFade) return;
            const elements = document.querySelectorAll(
                ".content-container > :not(.section-tabs), " +
                ".title-container .main-goal, .title-container .main-location, " +
                ".title-container > .links-container, .page-gallery .project-gallery"
            );
            const fade = { animations: [] };
            outgoingFade = fade;
            elements.forEach(element => {
                fade.animations.push(element.animate([
                    { opacity: getComputedStyle(element).opacity },
                    { opacity: 0 }
                ], { duration: 500, easing: "ease-in-out", fill: "forwards" }));
            });
            Promise.all(fade.animations.map(animation => animation.finished)).then(() => {
                if (outgoingFade === fade) window.location.assign(url.href);
            }).catch(() => {
                // Clicking the current tab cancels the departure and restores it.
            });
        }
    });

    // Late font/layout changes may refine restoration, but must never fight
    // the visitor's next scroll or interaction.
    const stopRestoring = () => { restoration = null; };
    ["wheel", "touchstart", "pointerdown", "keydown"].forEach(type => {
        window.addEventListener(type, stopRestoring, { passive: true });
    });

    // Sample the same viewport-sized gradient behind the tabs, including on
    // mobile browsers that do not support background-attachment: fixed.
    const syncBackground = () => {
        frame = 0;
        clearMinimumHeight();
        if (!mobile.matches) return;
        const tabs = getTabs();
        if (!tabs) return;
        const backdrop = background.getBoundingClientRect();
        const bounds = tabs.getBoundingClientRect();
        const properties = {
            "--navigation-background-height": `${backdrop.height}px`,
            "--navigation-background-offset": `${backdrop.top - bounds.top}px`
        };
        for (const [name, value] of Object.entries(properties)) {
            if (tabs.style.getPropertyValue(name) !== value) tabs.style.setProperty(name, value);
        }
    };

    const schedule = () => {
        if (!frame) frame = window.requestAnimationFrame(syncBackground);
    };

    const prepareHomeLines = () => {
        if (currentPath !== "/") return;
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const content = document.querySelector(".content-container");
        if (!content) return;
        const units = [];
        const intactLines = ".content-section-header, .experience-title, .education-title, " +
            ".portfolio-title, .certifications-title, .content-title-link";
        content.querySelectorAll(":scope > :not(.section-tabs)").forEach(section => {
            if (content.classList.contains("home-line-reveal")) {
                units.push(...section.querySelectorAll(".home-line-word, .home-line-item"));
                return;
            }
            const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT, {
                acceptNode: node => node.textContent.trim() &&
                    !node.parentElement.closest(`${intactLines}, svg, script, style`)
                    ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
            });
            const nodes = [];
            while (walker.nextNode()) nodes.push(walker.currentNode);
            nodes.forEach(node => {
                const fragment = document.createDocumentFragment();
                node.textContent.split(/(\s+)/).forEach(text => {
                    if (!text.trim()) {
                        fragment.append(document.createTextNode(text));
                        return;
                    }
                    const word = document.createElement("span");
                    word.className = "home-line-word";
                    word.textContent = text;
                    fragment.append(word);
                    units.push(word);
                });
                node.replaceWith(fragment);
            });
            section.querySelectorAll(`${intactLines}, img`).forEach(element => {
                if (element.parentElement.closest(intactLines)) return;
                element.classList.add("home-line-item");
                units.push(element);
            });
        });
        const measure = () => {
            const positions = units.map(element => ({
                element, top: element.getBoundingClientRect().top
            })).sort((a, b) => a.top - b.top);
            let line = -1;
            let top = -Infinity;
            positions.forEach(entry => {
                if (entry.top - top > 5) {
                    line++;
                    top = entry.top;
                }
                entry.element.style.setProperty("--home-line-delay", `${line * 50}ms`);
            });
        };
        measure();
        content.classList.add("home-line-reveal");
        // Font metrics can change line wrapping before the page is revealed.
        if (document.fonts?.status === "loading") document.fonts.ready.then(measure);
    };

    initializeMobileShell();
    prepareHomeLines();
    restorePosition();
    syncBackground();
    const handleTransition = event => {
        // A preference change or unsupported capture may cancel a transition.
        event.viewTransition?.ready.catch(() => {});
        event.viewTransition?.updateCallbackDone.catch(() => {});
        event.viewTransition?.finished.catch(() => {});
    };
    window.addEventListener("pageswap", handleTransition);
    window.addEventListener("pagereveal", event => {
        handleTransition(event);
        if (event.viewTransition && !mobile.matches &&
            navigationPaths.includes(currentPath) &&
            !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            // Keep page content out of the incoming snapshot, then start its
            // normal fade only after the name has reached its final size.
            document.body.classList.add("content-awaiting-transition");
            const revealContent = () => {
                document.body.classList.remove("content-awaiting-transition");
            };
            event.viewTransition.finished.then(revealContent, revealContent);
        }
        restorePosition();
        syncBackground();
        // The incoming snapshot is captured after pagereveal. Do not move its
        // live header later while that snapshot is animating.
        if (event.viewTransition) restoration = null;
    });
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    window.visualViewport?.addEventListener("resize", schedule, { passive: true });
    mobile.addEventListener("change", () => {
        cancelOutgoingFade();
        if (mobile.matches) {
            initializeMobileShell();
            schedule();
        } else if (shell) {
            // Re-enter the original desktop document and its two-column layout.
            history.scrollRestoration = originalScrollRestoration;
            window.location.reload();
        }
    });
    window.addEventListener("popstate", event => {
        if (!shell) return;
        const url = new URL(window.location.href);
        if (!navigationPaths.includes(pagePath(url.pathname))) {
            window.location.reload();
            return;
        }
        navigateMobile(url, event.state || {}).catch(() => window.location.reload());
    });
    document.fonts?.ready.then(() => {
        restorePosition();
        restoration = null;
        schedule();
    });
    if (typeof ResizeObserver === "function") {
        const observer = new ResizeObserver(schedule);
        observer.observe(document.body);
        observer.observe(background);
    }
})();
