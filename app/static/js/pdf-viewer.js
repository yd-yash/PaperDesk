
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


// Get HTML elements

const fileInput = document.getElementById("pdf-file-input");
const canvas = document.getElementById("pdf-canvas");
const placeholder = document.getElementById("pdf-placeholder");
const status = document.getElementById("pdf-status");

const context = canvas.getContext("2d");


// =========================================
// Load Selected PDF
// =========================================

fileInput.addEventListener("change", async function () {

    const file = fileInput.files[0];

    if (!file) {
        return;
    }

    // Check file type

    if (file.type !== "application/pdf") {
        status.textContent = "Please select a valid PDF file.";
        return;
    }

    try {

        status.textContent = "Loading PDF...";

        // Read PDF file

        const fileData = await file.arrayBuffer();

        // Load document using PDF.js

        const loadingTask = pdfjsLib.getDocument({
            data: new Uint8Array(fileData),

            cMapUrl: new URL(
                "../vendor/pdfjs/web/cmaps/",
                import.meta.url
            ).toString(),

            cMapPacked: true
        });

        const pdf = await loadingTask.promise;

        // Retrieve first page

        const page = await pdf.getPage(1);

        // Define rendering scale

        const scale = 1.3;

        const viewport = page.getViewport({
            scale: scale
        });

        // Set canvas dimensions

        canvas.width = viewport.width;
        canvas.height = viewport.height;

        // Render page

        await page.render({
            canvasContext: context,
            viewport: viewport
        }).promise;

        // Update interface

        canvas.hidden = false;
        placeholder.hidden = true;

        status.textContent =
            `${file.name} | Page 1 of ${pdf.numPages}`;

        console.log("PDF loaded successfully.");
        console.log("Total pages:", pdf.numPages);

    } catch (error) {

        console.error("PDF loading error:", error);

        status.textContent =
            "Unable to load PDF. Check the browser console.";

    }

});
