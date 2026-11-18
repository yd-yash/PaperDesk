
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


// Fetch documents from Flask
async function fetchDocuments() {

    try {

        libraryLoading.textContent = "Loading documents...";

        const response = await fetch("/api/documents");

        if (!response.ok) {
            throw new Error("Unable to fetch documents.");
        }

        const result = await response.json();

        // Clear the previous document list.
        documentList.innerHTML = "";

        // Handle an empty library.
        if (result.total === 0) {

            libraryLoading.textContent = "Your library is empty.";
            return;

        }

        libraryLoading.hidden = true;

        
        // Create a library item for every document.
        result.documents.forEach(function (item) {

            // Main document button.
            const documentItem = document.createElement("button");

            documentItem.type = "button";
            documentItem.className = "document-item";
            documentItem.dataset.documentId = item.id;

            // Document filename.
            const filename = document.createElement("span");
            filename.className = "document-filename";
            filename.textContent = item.filename;

            // Format file size.
            const fileSize = document.createElement("span");
            fileSize.className = "document-metadata";

            const sizeInKB = item.file_size / 1024;

            const formattedSize = sizeInKB >= 1024
                ? `${(sizeInKB / 1024).toFixed(2)} MB`
                : `${sizeInKB.toFixed(1)} KB`;

            // Short ID helps distinguish duplicate filenames.
            fileSize.textContent =
                `${formattedSize} · ${item.id.slice(0, 8)}`;

            documentItem.appendChild(filename);
            documentItem.appendChild(fileSize);

            // Open the selected PDF.
            documentItem.addEventListener("click", async function () {

                try {

                    await window.loadDocument(
                        item.id,
                        item.filename
                    );

                } catch (error) {

                    console.error("Unable to open document:", error);

                }

            });

            documentList.appendChild(documentItem);

        });

    } catch (error) {

        console.error("Document library error:", error);

        libraryLoading.textContent =
            "Unable to load your documents.";

    }

}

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

