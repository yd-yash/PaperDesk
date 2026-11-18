
/* =========================================
   PaperDesk Notes Editor
   ========================================= */

document.addEventListener("DOMContentLoaded", () => {

    const editor = document.getElementById("notes-editor");
    const toolbar = document.getElementById("notes-toolbar");
    const preview = document.getElementById("notes-preview");

    const editButton = document.getElementById("edit-mode-button");
    const previewButton = document.getElementById("preview-mode-button");

    const saveStatus = document.getElementById("notes-save-status");
    const wordCount = document.getElementById("notes-word-count");

    const STORAGE_KEY = "paperdesk-notes";

    let autosaveTimer = null;

    // Stop if the Notes Editor is not present.
    if (!editor) return;

    /* -----------------------------------------
    Local Autosave
    ----------------------------------------- */

    function saveNotes() {
        try {
            localStorage.setItem(STORAGE_KEY, editor.value);
            saveStatus.textContent = "Saved locally";
        } catch (error) {
            console.error("Failed to save notes:", error);
            saveStatus.textContent = "Save failed";
        }
    }

    function restoreNotes() {
        try {
            const savedNotes = localStorage.getItem(STORAGE_KEY);

            if (savedNotes !== null) {
                editor.value = savedNotes;
                saveStatus.textContent = "Restored";
                return true;
            }

            return false;

        } catch (error) {
            console.error("Failed to restore notes:", error);
            saveStatus.textContent = "Restore failed";
            return false;
        }
    }


    /* -----------------------------------------
       Word Count
       ----------------------------------------- */

    function updateWordCount() {

        const text = editor.value.trim();

        const words = text === ""
            ? 0
            : text.split(/\s+/).length;

        wordCount.textContent = `${words} words`;
    }


    /* -----------------------------------------
       Insert / Wrap Selected Text
       ----------------------------------------- */

    function insertAroundSelection(before, after = before, placeholder = "text") {

        const start = editor.selectionStart;
        const end = editor.selectionEnd;

        const selectedText = editor.value.substring(start, end);
        const textToInsert = selectedText || placeholder;

        const replacement = before + textToInsert + after;

        editor.setRangeText(replacement, start, end, "select");

        // Place the cursor inside the formatting.
        if (!selectedText) {
            editor.selectionStart = start + before.length;
            editor.selectionEnd = start + before.length + placeholder.length;
        }

        editor.focus();
        updateWordCount();
        editor.dispatchEvent(new Event("input", { bubbles: true }));
    }


    /* -----------------------------------------
       Toolbar Actions
       ----------------------------------------- */

    toolbar.addEventListener("click", (event) => {

        const button = event.target.closest("button[data-action]");

        if (!button) return;

        const action = button.dataset.action;

        switch (action) {

            case "bold":
                insertAroundSelection("**", "**", "bold text");
                break;

            case "italic":
                insertAroundSelection("*", "*", "italic text");
                break;

            case "heading": {

                const start = editor.selectionStart;
                const lineStart = editor.value.lastIndexOf("\n", start - 1) + 1;

                editor.setRangeText("## ", lineStart, lineStart, "end");
                editor.focus();
                editor.dispatchEvent(new Event("input", { bubbles: true }));
                updateWordCount();
                break;
            }

            case "link":
                insertAroundSelection("[", "](https://example.com)", "link text");
                break;

            case "code":
                insertAroundSelection("`", "`", "code");
                break;

            case "math":
                insertAroundSelection("$", "$", "x^2");
                break;
        }

        saveStatus.textContent = "Unsaved changes";
    });



    /* -----------------------------------------
       Markdown Preview Rendering
       ----------------------------------------- */


    function renderPreview() {

        const markdown = editor.value.trim();

        if (!markdown) {
            preview.textContent = "Nothing to preview yet.";
            return;
        }

        // 1. Convert Markdown to HTML.
        const rawHTML = marked.parse(markdown);

        // 2. Sanitize the HTML.
        const safeHTML = DOMPurify.sanitize(rawHTML);

        // 3. Insert sanitized HTML into the preview.
        preview.innerHTML = safeHTML;

        // 4. Render LaTeX mathematics.
        renderMathInElement(preview, {
            delimiters: [
                { left: "$$", right: "$$", display: true },
                { left: "$", right: "$", display: false }
            ],
            throwOnError: false,
            trust: false,
            strict: "ignore"
        });
    }



    /* -----------------------------------------
       Edit / Preview Mode
       ----------------------------------------- */

    function setMode(mode) {

        const isPreview = mode === "preview";

        if (isPreview) {
            renderPreview();
        }

        editor.hidden = isPreview;
        preview.hidden = !isPreview;
        toolbar.hidden = isPreview;

        editButton.classList.toggle("active", !isPreview);
        previewButton.classList.toggle("active", isPreview);

        editButton.setAttribute("aria-pressed", String(!isPreview));
        previewButton.setAttribute("aria-pressed", String(isPreview));

        if (!isPreview) {
            editor.focus();
        }
    }

    editButton.addEventListener("click", () => setMode("edit"));
    previewButton.addEventListener("click", () => setMode("preview"));


    /* -----------------------------------------
       Editor Input
       ----------------------------------------- */

    editor.addEventListener("input", () => {

    updateWordCount();
    saveStatus.textContent = "Unsaved changes";

    clearTimeout(autosaveTimer);

    autosaveTimer = setTimeout(() => {
        saveNotes();
    }, 500);

});


    /* -----------------------------------------
   Initial State
   ----------------------------------------- */

    const notesRestored = restoreNotes();
    updateWordCount();

    if (!notesRestored) {
        saveStatus.textContent = "Ready";
    }
});
