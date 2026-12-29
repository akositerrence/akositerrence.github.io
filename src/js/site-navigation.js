(() => {
    const background = document.querySelector(".site-background");
    const tabs = document.querySelector(".home-tabs-mobile, .gallery-tabs");
    if (!background || !tabs) return;

    const mobile = window.matchMedia("(max-width: 47.999rem)");
    let frame = 0;

    // Sample the same viewport-sized gradient behind the tabs, including on
    // mobile browsers that do not support background-attachment: fixed.
    const syncBackground = () => {
        frame = 0;
        if (!mobile.matches) return;
        const backdrop = background.getBoundingClientRect();
        const bounds = tabs.getBoundingClientRect();
        tabs.style.setProperty("--navigation-background-height", `${backdrop.height}px`);
        tabs.style.setProperty("--navigation-background-offset", `${backdrop.top - bounds.top}px`);
    };

    const schedule = () => {
        if (!frame) frame = window.requestAnimationFrame(syncBackground);
    };

    syncBackground();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    window.visualViewport?.addEventListener("resize", schedule, { passive: true });
    mobile.addEventListener("change", schedule);
    document.fonts?.ready.then(schedule);
    if (typeof ResizeObserver === "function") {
        const observer = new ResizeObserver(schedule);
        observer.observe(document.body);
        observer.observe(background);
    }
})();
