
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


 
// =========================================
// Document Library
// =========================================

const libraryLoading = document.getElementById("library-loading");
const documentList = document.getElementById("document-list");

const documentSearch = document.getElementById("document-search");
const clearSearchButton = document.getElementById("clear-search");
const searchEmptyMessage = document.getElementById("search-empty-message");


// =========================================
// Document Search
// =========================================

function filterDocuments() {

    const query = documentSearch.value.trim().toLowerCase();

    const documentItems = documentList.querySelectorAll(
        ".document-item"
    );

    let visibleCount = 0;

    documentItems.forEach(function (item) {

        const filename = item.dataset.filename || "";
        const displayName = item.dataset.displayName || "";

        const matches =
            filename.includes(query) ||
            displayName.includes(query);

        item.hidden = !matches;

        if (matches) {
            visibleCount++;
        }

    });

    clearSearchButton.hidden = query.length === 0;

    searchEmptyMessage.hidden =
        query.length === 0 || visibleCount > 0;

}

// Fetch documents from Flask
async function fetchDocuments() {
    try {
        libraryLoading.hidden = false;
        libraryLoading.textContent = "Loading documents...";

        const response = await fetch("/api/documents");

        if (!response.ok) {
            throw new Error("Unable to fetch documents.");
        }

        const result = await response.json();

        documentList.innerHTML = "";

        if (result.total === 0) {
            libraryLoading.textContent = "Your library is empty.";
            searchEmptyMessage.hidden = true;
            return;
        }

        libraryLoading.hidden = true;

        result.documents.forEach(function (item) {
            // Container for the document and its actions.
            const documentItem = document.createElement("div");

            documentItem.className = "document-item";
            documentItem.dataset.documentId = item.id;
            documentItem.dataset.filename = item.filename.toLowerCase();
            documentItem.dataset.displayName =
                (item.display_name || item.filename).toLowerCase();

            // Button to open the PDF.
            const openButton = document.createElement("button");

            openButton.type = "button";
            openButton.className = "document-open-button";
            openButton.dataset.documentId = item.id;

            const filename = document.createElement("span");
            filename.className = "document-filename";
            filename.textContent = item.display_name || item.filename;

            const fileSize = document.createElement("span");
            fileSize.className = "document-metadata";

            const sizeInKB = item.file_size / 1024;

            const formattedSize = sizeInKB >= 1024
                ? `${(sizeInKB / 1024).toFixed(2)} MB`
                : `${sizeInKB.toFixed(1)} KB`;

            fileSize.textContent =
                `${formattedSize} · ${item.id.slice(0, 8)}`;

            openButton.appendChild(filename);
            openButton.appendChild(fileSize);

            openButton.addEventListener("click", async function () {
                try {
                    await window.loadDocument(
                        item.id,
                        item.display_name || item.filename
                    );
                } catch (error) {
                    console.error("Unable to open document:", error);
                }
            });

            // Rename button.
            const renameButton = document.createElement("button");

            renameButton.type = "button";
            renameButton.className = "document-rename-button";
            renameButton.textContent = "Rename";
            renameButton.title = "Rename document";

            renameButton.addEventListener("click", async function () {
                const currentName = item.display_name || item.filename;

                const newName = window.prompt(
                    "Enter a new display name:",
                    currentName
                );

                if (newName === null) {
                    return;
                }

                try {
                    const renameResponse = await fetch(
                        `/api/documents/${item.id}/rename`,
                        {
                            method: "PATCH",
                            headers: {
                                "Content-Type": "application/json"
                            },
                            body: JSON.stringify({
                                display_name: newName
                            })
                        }
                    );

                    const renameResult = await renameResponse.json();

                    if (!renameResponse.ok) {
                        throw new Error(
                            renameResult.error || "Unable to rename document."
                        );
                    }

                    await fetchDocuments();

                } catch (error) {
                    console.error("Document rename error:", error);
                    window.alert(error.message);
                }
            });


            // Delete button.
            const deleteButton = document.createElement("button");

            deleteButton.type = "button";
            deleteButton.className = "document-delete-button";
            deleteButton.textContent = "Delete";
            deleteButton.title = "Delete document";

            deleteButton.addEventListener("click", async function () {
                const documentName = item.display_name || item.filename;

                const confirmed = window.confirm(
                    `Delete "${documentName}"?\n\n` +
                    "This will permanently delete the PDF and its notes."
                );

                if (!confirmed) {
                    return;
                }

                deleteButton.disabled = true;
                deleteButton.textContent = "Deleting...";

                try {
                    // Wait for any pending notes save to finish.
                    if (window.prepareDocumentDeletion) {
                        await window.prepareDocumentDeletion(item.id);
                    }

                    const deleteResponse = await fetch(
                        `/api/documents/${item.id}`,
                        { method: "DELETE" }
                    );

                    const deleteResult = await deleteResponse.json();

                    if (!deleteResponse.ok) {
                        throw new Error(
                            deleteResult.error || "Unable to delete document."
                        );
                    }

                    // Notify the viewer and notes editor.
                    window.dispatchEvent(
                        new CustomEvent("paperdesk:document-deleted", {
                            detail: { documentId: item.id }
                        })
                    );

                    // Refresh the library.
                    await fetchDocuments();

                } catch (error) {
                    console.error("Document deletion error:", error);
                    window.alert(error.message);

                    if (window.cancelDocumentDeletion) {
                        window.cancelDocumentDeletion(item.id);
                    }

                    deleteButton.disabled = false;
                    deleteButton.textContent = "Delete";
                }
            });

            documentItem.appendChild(openButton);
            documentItem.appendChild(renameButton);
            documentItem.appendChild(deleteButton);

            documentList.appendChild(documentItem);
        });

        filterDocuments();

    } catch (error) {
        console.error("Document library error:", error);

        libraryLoading.hidden = false;
        libraryLoading.textContent =
            "Unable to load your documents.";
    }
}

window.addEventListener("paperdesk:document-uploaded", async (event) => {
    await fetchDocuments();
    updateSelectedDocument(event.detail.documentId);
});

// =========================================
// Currently Selected Document
// =========================================

function updateSelectedDocument(documentId) {

    const documentItems = documentList.querySelectorAll(
        ".document-item"
    );

    documentItems.forEach(function (item) {

        const isSelected =
            item.dataset.documentId === documentId;

        item.classList.toggle("active", isSelected);

        item.setAttribute(
            "aria-current",
            isSelected ? "true" : "false"
        );

    });

}


// Listen for PDF loading events.
window.addEventListener("paperdesk:document-loaded", function (event) {

    updateSelectedDocument(event.detail.documentId);

});

// Fetch documents when PaperDesk opens.
fetchDocuments();

// Filter documents while typing.
documentSearch.addEventListener("input", filterDocuments);

// Clear the current search.
clearSearchButton.addEventListener("click", function () {

    documentSearch.value = "";

    filterDocuments();

    documentSearch.focus();

});
