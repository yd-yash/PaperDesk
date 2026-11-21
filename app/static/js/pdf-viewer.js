
// =========================================
// PaperDesk - PDF Viewer
// =========================================


// Import PDF.js

import * as pdfjsLib from
    "../vendor/pdfjs/build/pdf.mjs";


// Configure PDF.js worker

pdfjsLib.GlobalWorkerOptions.workerSrc =
    new URL(
        "../vendor/pdfjs/build/pdf.worker.mjs",
        import.meta.url
    ).toString();


// =========================================
// Application State
// =========================================
let pdfDocument = null;
let currentLoadingTask = null;
let currentPage = 1;
let currentScale = 1.3;

let renderTask = null;
let renderRequestId = 0;

let currentFileName = "";
let currentDocumentId = null;

const MIN_SCALE = 0.5;
const MAX_SCALE = 3.0;
const SCALE_STEP = 0.25;

// =========================================
// HTML Elements
// =========================================

const fileInput = document.getElementById("pdf-file-input");

const canvas = document.getElementById("pdf-canvas");
const context = canvas.getContext("2d");

const pdfPage = document.getElementById("pdf-page");

let activeTextLayer = null;

const placeholder = document.getElementById("pdf-placeholder");
const status = document.getElementById("pdf-status");

const prevButton = document.getElementById("prev-page");
const nextButton = document.getElementById("next-page");

const pageNumberInput = document.getElementById("page-number");
const totalPagesDisplay = document.getElementById("total-pages");

const zoomInButton = document.getElementById("zoom-in");
const zoomOutButton = document.getElementById("zoom-out");
const fitWidthButton = document.getElementById("fit-width");

const zoomLevelDisplay = document.getElementById("zoom-level");

const pdfContainer = document.getElementById("pdf-container");


// =========================================
// Update Navigation Controls
// =========================================

function updateNavigationControls() {

    if (!pdfDocument) {
        return;
    }

    prevButton.disabled = currentPage <= 1;

    nextButton.disabled =
        currentPage >= pdfDocument.numPages;

    pageNumberInput.disabled = false;

    pageNumberInput.min = 1;
    pageNumberInput.max = pdfDocument.numPages;

    pageNumberInput.value = currentPage;

    totalPagesDisplay.textContent =
        pdfDocument.numPages;

}

function updateZoomControls() {

    zoomLevelDisplay.textContent =
        `${Math.round(currentScale * 100)}%`;

    zoomInButton.disabled =
        !pdfDocument || currentScale >= MAX_SCALE;

    zoomOutButton.disabled =
        !pdfDocument || currentScale <= MIN_SCALE;

    fitWidthButton.disabled = !pdfDocument;
}

// =========================================
// Render Selectable PDF Text Layer
// =========================================

async function renderTextLayer(page, viewport, requestId) {

    // Remove the previous text layer.
    if (activeTextLayer) {
        activeTextLayer.remove();
        activeTextLayer = null;
    }

    // Ignore outdated rendering requests.
    if (requestId !== renderRequestId) {
        return;
    }

    // Create a fresh text layer.
    const textLayerElement = document.createElement("div");

    textLayerElement.className = "textLayer";

    textLayerElement.style.width = `${viewport.width}px`;
    textLayerElement.style.height = `${viewport.height}px`;

    pdfPage.appendChild(textLayerElement);

    activeTextLayer = textLayerElement;

    try {

        const textContent = await page.getTextContent();

        if (requestId !== renderRequestId) {
            textLayerElement.remove();
            return;
        }

        const textLayer = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container: textLayerElement,
            viewport: viewport
        });

        await textLayer.render();

        if (requestId !== renderRequestId) {
            textLayerElement.remove();
            return;
        }

        console.log("PDF text layer rendered.");

    } catch (error) {

        textLayerElement.remove();

        if (activeTextLayer === textLayerElement) {
            activeTextLayer = null;
        }

        if (requestId === renderRequestId) {
            console.error("Text layer rendering error:", error);
        }

    }
}

// =========================================
// Render PDF Page
// =========================================

async function renderPage(pageNumber) {

    if (!pdfDocument) {
        return;
    }

    // Keep page number within valid limits

    pageNumber = Math.max(
        1,
        Math.min(pageNumber, pdfDocument.numPages)
    );

    // Identify this rendering request

    const requestId = ++renderRequestId;

    // Cancel any previous rendering task

    if (renderTask) {

        const previousTask = renderTask;

        previousTask.cancel();

        try {
            await previousTask.promise;
        } catch (error) {
            if (error.name !== "RenderingCancelledException") {
                console.error(error);
            }
        }

        renderTask = null;
    }

    // Ignore outdated requests

    if (requestId !== renderRequestId) {
        return;
    }

    try {

        // Retrieve requested page

        const page = await pdfDocument.getPage(pageNumber);

        if (requestId !== renderRequestId) {
            return;
        }

        // Define rendering dimensions

        const viewport = page.getViewport({
            scale: currentScale
        });

        // Set canvas dimensions

        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);

        // Render the page

        const task = page.render({
            canvasContext: context,
            viewport: viewport
        });

        renderTask = task;

        await task.promise;

        if (requestId !== renderRequestId) {
            return;
        }

        renderTask = null;

        // Update application state.

        currentPage = pageNumber;

        // Show the page wrapper.
        pdfPage.hidden = false;

        // Set the page dimensions.
        pdfPage.style.width = `${viewport.width}px`;
        pdfPage.style.height = `${viewport.height}px`;

        // Render selectable text over the canvas.
        await renderTextLayer(page, viewport, requestId);

        // Ignore outdated requests.
        if (requestId !== renderRequestId) {
            return;
        }

        window.dispatchEvent(
            new CustomEvent("paperdesk:pdf-page-changed", {
                detail: {
                    documentId: currentDocumentId,
                    pageNumber: currentPage,
                    totalPages: pdfDocument.numPages
                }
            })
        );

        // Update interface

        pdfPage.hidden = false;
        placeholder.hidden = true;

        updateNavigationControls();
        updateZoomControls();

        status.textContent =
            `${currentFileName} | Page ${currentPage} of ${pdfDocument.numPages}`;

        console.log(`Rendered page ${currentPage}`);

    } catch (error) {

        if (error.name === "RenderingCancelledException") {
            return;
        }

        console.error("Page rendering error:", error);

        status.textContent = "Unable to render PDF page.";

    }

}


// =========================================
// Load an Existing PDF from Flask
// =========================================

async function loadDocument(documentId, filename) {

    status.textContent = "Loading PDF...";

    // Construct the URL for the stored PDF.
    const documentUrl =
        `/api/documents/${documentId}/file`;

    // Create a PDF.js loading task.
    const newLoadingTask = pdfjsLib.getDocument({

        url: documentUrl,

        cMapUrl: new URL(
            "../vendor/pdfjs/web/cmaps/",
            import.meta.url
        ).toString(),

        cMapPacked: true

    });

    // Wait until the PDF is loaded.
    const newDocument = await newLoadingTask.promise;

    // Cancel any ongoing page rendering.
    renderRequestId++;

    if (renderTask) {
        renderTask.cancel();
        renderTask = null;
    }

    // Destroy the previous PDF loading task.
    if (currentLoadingTask) {
        await currentLoadingTask.destroy();
    }

    // Update application state.
    currentLoadingTask = newLoadingTask;
    pdfDocument = newDocument;

    currentDocumentId = documentId;
    currentFileName = filename;

    currentPage = 1;
    currentScale = 1.3;

    window.dispatchEvent(
        new CustomEvent("paperdesk:pdf-page-changed", {
            detail: {
                documentId: currentDocumentId,
                pageNumber: currentPage,
                totalPages: pdfDocument.numPages
            }
        })
    );

    // Update viewer information.
    totalPagesDisplay.textContent =
        pdfDocument.numPages;

    updateNavigationControls();
    updateZoomControls();

    // Render the first page.
    await renderPage(1);

    status.textContent = `Loaded: ${filename}`;

    window.dispatchEvent(
        new CustomEvent("paperdesk:document-loaded", {
            detail: {
                documentId: documentId
            }
        })
    );

    console.log("PDF loaded successfully.");
    console.log("Document ID:", currentDocumentId);
    console.log("Total pages:", pdfDocument.numPages);
}


// Make the function accessible to other frontend scripts.
window.loadDocument = loadDocument;


/* =========================================
   Bookmark Navigation Interface
   ========================================= */

window.getCurrentPdfState = function () {

    if (!pdfDocument || !currentDocumentId) {
        return null;
    }

    return {
        documentId: currentDocumentId,
        pageNumber: currentPage,
        totalPages: pdfDocument.numPages
    };
};


window.goToPdfPage = function (pageNumber) {

    if (!pdfDocument) {
        return;
    }

    if (
        !Number.isInteger(pageNumber) ||
        pageNumber < 1 ||
        pageNumber > pdfDocument.numPages
    ) {
        console.error("Invalid bookmark page number:", pageNumber);
        return;
    }

    renderPage(pageNumber);

};



/* =========================================
   Clear Deleted Document
   ========================================= */

window.clearDeletedDocument = async function (documentId) {

    // Only clear the PDF if the deleted document is open.
    if (currentDocumentId !== documentId) {
        return;
    }

    // Invalidate pending render requests.
    renderRequestId++;

    // Cancel any active rendering task.
    if (renderTask) {
        try {
            renderTask.cancel();
        } catch (error) {
            console.warn("Unable to cancel render task:", error);
        }

        renderTask = null;
    }

    // Release the PDF.js loading task.
    if (currentLoadingTask) {
        try {
            await currentLoadingTask.destroy();
        } catch (error) {
            console.warn("Unable to destroy PDF loading task:", error);
        }

        currentLoadingTask = null;
    }

    pdfDocument = null;
    currentDocumentId = null;
    currentFileName = "";
    currentPage = 1;

    // Clear the PDF canvas.
    canvas.width = 0;
    canvas.height = 0;

    pdfPage.hidden = true;

    if (activeTextLayer) {
        activeTextLayer.remove();
        activeTextLayer = null;
    }

    // Reset navigation.
    pageNumberInput.value = "";
    pageNumberInput.disabled = true;

    totalPagesDisplay.textContent = "0";

    prevButton.disabled = true;
    nextButton.disabled = true;

    // Reset zoom controls.
    currentScale = 1.3;
    updateZoomControls();

    // Show the empty viewer.
    placeholder.hidden = false;
    status.textContent = "No document selected.";

    console.log("Deleted document cleared from PDF viewer.");
};


// Listen for document deletion.
window.addEventListener(
    "paperdesk:document-deleted",
    async (event) => {
        await window.clearDeletedDocument(event.detail.documentId);
    }
);


// =========================================
// Load Selected PDF
// =========================================


fileInput.addEventListener("change", async function () {

    const file = fileInput.files[0];

    if (!file) {
        return;
    }

    // Validate file
    if (
        file.type !== "application/pdf" &&
        !file.name.toLowerCase().endsWith(".pdf")
    ) {
        status.textContent = "Please select a valid PDF file.";
        fileInput.value = "";
        return;
    }

    try {

        status.textContent = "Uploading PDF...";

        // Step 1: Upload PDF to Flask
        const formData = new FormData();
        formData.append("pdf", file);

        const uploadResponse = await fetch("/api/documents", {
            method: "POST",
            body: formData
        });

        const uploadResult = await uploadResponse.json();

        if (!uploadResponse.ok) {
            throw new Error(
                uploadResult.error || "PDF upload failed."
            );
        }

        const documentId = uploadResult.document_id;

        console.log("Document uploaded:", documentId);

        // Step 2: Construct the stored PDF URL
        // Load the newly uploaded PDF.
        await window.loadDocument(
            documentId,
            uploadResult.filename
        );

        // Notify the library that a new document was uploaded.
        window.dispatchEvent(
            new CustomEvent("paperdesk:document-uploaded", {
                detail: { documentId }
            })
        );

    } catch (error) {

        console.error("PDF loading error:", error);

        status.textContent =
            error.message || "Unable to load PDF.";

    }

});



// =========================================
// Previous Page
// =========================================

prevButton.addEventListener("click", function () {

    if (currentPage > 1) {
        renderPage(currentPage - 1);
    }

});


// =========================================
// Next Page
// =========================================

nextButton.addEventListener("click", function () {

    if (
        pdfDocument &&
        currentPage < pdfDocument.numPages
    ) {
        renderPage(currentPage + 1);
    }

});


// =========================================
// Direct Page Navigation
// =========================================

pageNumberInput.addEventListener("change", function () {

    if (!pdfDocument) {
        return;
    }

    const requestedPage = parseInt(
        pageNumberInput.value,
        10
    );

    if (Number.isNaN(requestedPage)) {
        pageNumberInput.value = currentPage;
        return;
    }

    renderPage(requestedPage);

});

// Zoom In

zoomInButton.addEventListener("click", function () {

    if (currentScale < MAX_SCALE) {

        currentScale = Math.min(
            currentScale + SCALE_STEP,
            MAX_SCALE
        );

        renderPage(currentPage);
    }

});


// Zoom Out

zoomOutButton.addEventListener("click", function () {

    if (currentScale > MIN_SCALE) {

        currentScale = Math.max(
            currentScale - SCALE_STEP,
            MIN_SCALE
        );

        renderPage(currentPage);
    }

});

// Fit PDF to available width

fitWidthButton.addEventListener("click", async function () {

    if (!pdfDocument) {
        return;
    }

    const page = await pdfDocument.getPage(currentPage);

    const viewport = page.getViewport({
        scale: 1
    });

    const availableWidth =
        pdfContainer.clientWidth - 40;

    currentScale = Math.max(
        MIN_SCALE,
        Math.min(
            availableWidth / viewport.width,
            MAX_SCALE
        )
    );

    renderPage(currentPage);

});