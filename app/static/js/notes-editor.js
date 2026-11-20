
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

    // Track unsaved modifications.
    let hasUnsavedChanges = false;

    // Serialize save operations.
    let saveQueue = Promise.resolve();

    // Track the most recently saved content.
    let lastSavedContent = "";

    let documentSwitchQueue = Promise.resolve();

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

    async function saveNotes(
        documentId = currentDocumentId,
        content = editor.value
    ) {
        if (!documentId) {
            return false;
        }

        const operation = saveQueue.then(async () => {
            if (currentDocumentId === documentId) {
                saveStatus.textContent = "Saving...";
            }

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

                lastSavedContent = content;
                const draftKey = `paperdesk-draft-${documentId}`;

                if (localStorage.getItem(draftKey) === content) {
                    localStorage.removeItem(draftKey);
                }

                if (currentDocumentId === documentId) {
                    if (editor.value === content) {
                        hasUnsavedChanges = false;
                        saveStatus.textContent = "Saved";
                    } else {
                        hasUnsavedChanges = true;
                        saveStatus.textContent = "Unsaved changes";
                    }
                }

                return true;

            } catch (error) {
                console.error("Notes save error:", error);

                if (currentDocumentId === documentId) {
                    hasUnsavedChanges = true;
                    saveStatus.textContent = "Save failed";
                }

                return false;
            }
        });

        // Keep the queue usable even if a save operation fails.
        saveQueue = operation.then(
            () => undefined,
            () => undefined
        );

        return await operation;
    }


    /* -----------------------------------------
       Load Notes from Flask
       ----------------------------------------- */

    async function loadNotes(documentId) {
        const requestId = ++loadRequestId;

        isLoadingNotes = true;
        currentDocumentId = documentId;

        editor.disabled = true;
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

            if (
                requestId !== loadRequestId ||
                currentDocumentId !== documentId
            ) {
                return;
            }

            lastSavedContent = result.content;

            const draftKey = `paperdesk-draft-${documentId}`;
            const recoveryDraft = localStorage.getItem(draftKey);

            if (recoveryDraft !== null) {
                editor.value = recoveryDraft;
            } else {
                editor.value = result.content;
            }

            updateWordCount();

            hasUnsavedChanges = editor.value !== result.content;

            if (hasUnsavedChanges) {
                saveStatus.textContent = "Unsaved changes";
                scheduleAutosave();
            } else {
                saveStatus.textContent = "Saved";
                localStorage.removeItem(draftKey);
            }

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
                editor.disabled = false;
            }
        }
    }

    async function switchDocument(documentId) {
        const previousDocumentId = currentDocumentId;

        clearTimeout(autosaveTimer);

        // Save the previous document before switching.
        if (
            previousDocumentId &&
            (
                hasUnsavedChanges ||
                editor.value !== lastSavedContent
            )
        ) {
            const previousContent = editor.value;

            // Preserve a recovery copy before attempting the server save.
            localStorage.setItem(
                `paperdesk-draft-${previousDocumentId}`,
                previousContent
            );

            editor.disabled = true;

            await saveNotes(previousDocumentId, previousContent);
        }

        await loadNotes(documentId);
    }


    /* -----------------------------------------
       Document Deletion Coordination
       ----------------------------------------- */

    window.prepareDocumentDeletion = async function (documentId) {

        if (currentDocumentId !== documentId) {
            return;
        }

        // Stop any scheduled autosave.
        clearTimeout(autosaveTimer);

        // Wait for an already-running or queued save.
        await saveQueue;
    };


    window.cancelDocumentDeletion = function (documentId) {

        if (currentDocumentId !== documentId) {
            return;
        }

        // Resume autosaving if deletion failed.
        if (
            hasUnsavedChanges ||
            editor.value !== lastSavedContent
        ) {
            scheduleAutosave();
        }
    };


    window.addEventListener(
        "paperdesk:document-deleted",
        (event) => {

            const documentId = event.detail.documentId;

            if (currentDocumentId !== documentId) {
                return;
            }

            // Invalidate any pending notes-loading request.
            loadRequestId++;

            clearTimeout(autosaveTimer);

            // Remove the local recovery draft.
            localStorage.removeItem(
                `paperdesk-draft-${documentId}`
            );

            // Clear the editor state.
            currentDocumentId = null;
            hasUnsavedChanges = false;
            lastSavedContent = "";

            editor.value = "";
            editor.disabled = true;

            updateWordCount();

            saveStatus.textContent = "Select a PDF to view its notes.";

            isLoadingNotes = false;
        }
    );

    /* -----------------------------------------
       Autosave
       ----------------------------------------- */

    function scheduleAutosave() {
        clearTimeout(autosaveTimer);

        hasUnsavedChanges = true;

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

        hasUnsavedChanges = true;

        saveStatus.textContent = "Unsaved changes";

        // Keep a local recovery copy of the latest edits.
        if (currentDocumentId) {
            localStorage.setItem(
                `paperdesk-draft-${currentDocumentId}`,
                editor.value
            );
        }

        scheduleAutosave();
    });


    /* -----------------------------------------
       Document Selection
       ----------------------------------------- */
    window.addEventListener(
        "paperdesk:document-loaded",
        (event) => {
            const documentId = event.detail.documentId;

            documentSwitchQueue = documentSwitchQueue
                .then(() => switchDocument(documentId))
                .catch((error) => {
                    console.error("Document switching error:", error);
                });
        }
    );


    /* -----------------------------------------
       Initial State
       ----------------------------------------- */

    editor.value = "";

    updateWordCount();

    saveStatus.textContent = "Select a PDF to view its notes.";

});
