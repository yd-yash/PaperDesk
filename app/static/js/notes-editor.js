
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

    if (!editor) return;

    let currentDocumentId = null;
    let autosaveTimer = null;
    let loadRequestId = 0;
    let isLoadingNotes = false;

    const AUTOSAVE_DELAY = 700;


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
       Save Notes to Flask
       ----------------------------------------- */

    async function saveNotes() {

        if (!currentDocumentId || isLoadingNotes) {
            return;
        }

        const documentId = currentDocumentId;
        const content = editor.value;

        saveStatus.textContent = "Saving...";

        try {

            const response = await fetch(
                `/api/documents/${documentId}/notes`,
                {
                    method: "PUT",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({ content })
                }
            );

            if (!response.ok) {
                throw new Error("Unable to save notes.");
            }

            // Do not update status if the user has switched documents.
            if (currentDocumentId === documentId) {
                saveStatus.textContent = "Saved";
            }

        } catch (error) {

            console.error("Notes save error:", error);

            if (currentDocumentId === documentId) {
                saveStatus.textContent = "Save failed";
            }
        }
    }


    /* -----------------------------------------
       Load Notes from Flask
       ----------------------------------------- */

    async function loadNotes(documentId) {

        const requestId = ++loadRequestId;

        clearTimeout(autosaveTimer);

        isLoadingNotes = true;
        currentDocumentId = documentId;

        editor.value = "";
        updateWordCount();

        saveStatus.textContent = "Loading notes...";

        try {

            const response = await fetch(
                `/api/documents/${documentId}/notes`
            );

            if (!response.ok) {
                throw new Error("Unable to load notes.");
            }

            const result = await response.json();

            // Ignore outdated requests.
            if (
                requestId !== loadRequestId ||
                currentDocumentId !== documentId
            ) {
                return;
            }

            editor.value = result.content;

            updateWordCount();

            saveStatus.textContent = "Saved";

        } catch (error) {

            console.error("Notes loading error:", error);

            if (
                requestId === loadRequestId &&
                currentDocumentId === documentId
            ) {
                saveStatus.textContent = "Load failed";
            }

        } finally {

            if (requestId === loadRequestId) {
                isLoadingNotes = false;
            }
        }
    }


    /* -----------------------------------------
       Autosave
       ----------------------------------------- */

    function scheduleAutosave() {

        clearTimeout(autosaveTimer);

        autosaveTimer = setTimeout(() => {
            saveNotes();
        }, AUTOSAVE_DELAY);
    }


    /* -----------------------------------------
       Insert / Wrap Selected Text
       ----------------------------------------- */

    function insertAroundSelection(
        before,
        after = before,
        placeholder = "text"
    ) {

        const start = editor.selectionStart;
        const end = editor.selectionEnd;

        const selectedText = editor.value.substring(start, end);
        const textToInsert = selectedText || placeholder;

        const replacement = before + textToInsert + after;

        editor.setRangeText(replacement, start, end, "select");

        if (!selectedText) {
            editor.selectionStart = start + before.length;
            editor.selectionEnd =
                start + before.length + placeholder.length;
        }

        editor.focus();

        updateWordCount();

        editor.dispatchEvent(
            new Event("input", { bubbles: true })
        );
    }


    /* -----------------------------------------
       Toolbar Actions
       ----------------------------------------- */

    toolbar.addEventListener("click", (event) => {

        const button = event.target.closest("button[data-action]");

        if (!button) return;

        switch (button.dataset.action) {

            case "bold":
                insertAroundSelection("**", "**", "bold text");
                break;

            case "italic":
                insertAroundSelection("*", "*", "italic text");
                break;

            case "heading": {

                const start = editor.selectionStart;

                const lineStart =
                    editor.value.lastIndexOf("\n", start - 1) + 1;

                editor.setRangeText(
                    "## ",
                    lineStart,
                    lineStart,
                    "end"
                );

                editor.focus();

                editor.dispatchEvent(
                    new Event("input", { bubbles: true })
                );

                updateWordCount();

                break;
            }

            case "link":
                insertAroundSelection(
                    "[",
                    "](https://example.com)",
                    "link text"
                );
                break;

            case "code":
                insertAroundSelection("`", "`", "code");
                break;

            case "math":
                insertAroundSelection("$", "$", "x^2");
                break;
        }
    });


    /* -----------------------------------------
       Markdown Preview
       ----------------------------------------- */

    function renderPreview() {

        const markdown = editor.value.trim();

        if (!markdown) {
            preview.textContent = "Nothing to preview yet.";
            return;
        }

        const rawHTML = marked.parse(markdown);

        const safeHTML = DOMPurify.sanitize(rawHTML);

        preview.innerHTML = safeHTML;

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

        editButton.setAttribute(
            "aria-pressed",
            String(!isPreview)
        );

        previewButton.setAttribute(
            "aria-pressed",
            String(isPreview)
        );

        if (!isPreview) {
            editor.focus();
        }
    }

    editButton.addEventListener(
        "click",
        () => setMode("edit")
    );

    previewButton.addEventListener(
        "click",
        () => setMode("preview")
    );


    /* -----------------------------------------
       Editor Input
       ----------------------------------------- */

    editor.addEventListener("input", () => {

        updateWordCount();

        if (isLoadingNotes) {
            return;
        }

        saveStatus.textContent = "Unsaved changes";

        scheduleAutosave();
    });


    /* -----------------------------------------
       Document Selection
       ----------------------------------------- */

    window.addEventListener(
        "paperdesk:document-loaded",
        (event) => {

            const documentId = event.detail.documentId;

            loadNotes(documentId);
        }
    );


    /* -----------------------------------------
       Initial State
       ----------------------------------------- */

    editor.value = "";

    updateWordCount();

    saveStatus.textContent = "Select a PDF to view its notes.";

});
