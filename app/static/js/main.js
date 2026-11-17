
// =========================================
// PaperDesk - Main JavaScript
// =========================================


// Get the required HTML elements

const libraryToggle = document.getElementById("library-toggle");
const appShell = document.getElementById("app-shell");


// =========================================
// Library Toggle
// =========================================

libraryToggle.addEventListener("click", function () {

    // Toggle the collapsed state
    const isCollapsed = appShell.classList.toggle("library-collapsed");

    // Update accessibility state
    libraryToggle.setAttribute(
        "aria-expanded",
        String(!isCollapsed)
    );

    console.log(
        isCollapsed
            ? "Library collapsed"
            : "Library expanded"
    );

});
