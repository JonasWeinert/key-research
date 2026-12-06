//! Defines the [PdfPageInkAnnotation] struct, exposing functionality related to a single
//! user annotation of type [PdfPageAnnotationType::Ink].

use crate::bindgen::{FPDF_ANNOTATION, FPDF_DOCUMENT, FPDF_PAGE, FS_POINTF};
use crate::error::{PdfiumError, PdfiumInternalError};
use crate::pdf::points::PdfPoints;
use crate::pdf::document::page::annotation::attachment_points::PdfPageAnnotationAttachmentPoints;
use crate::pdf::document::page::annotation::objects::PdfPageAnnotationObjects;
use crate::pdf::document::page::annotation::private::internal::PdfPageAnnotationPrivate;
use crate::pdf::document::page::object::ownership::PdfPageObjectOwnership;
use crate::pdf::document::page::objects::private::internal::PdfPageObjectsPrivate;
use crate::pdfium::PdfiumLibraryBindingsAccessor;
use std::marker::PhantomData;

#[cfg(doc)]
use {
    crate::pdf::document::page::annotation::PdfPageAnnotation,
    crate::pdf::document::page::annotation::PdfPageAnnotationType,
};

/// A single [PdfPageAnnotation] of type [PdfPageAnnotationType::Ink].
pub struct PdfPageInkAnnotation<'a> {
    handle: FPDF_ANNOTATION,
    objects: PdfPageAnnotationObjects<'a>,
    attachment_points: PdfPageAnnotationAttachmentPoints<'a>,
    lifetime: PhantomData<&'a FPDF_ANNOTATION>,
}

impl<'a> PdfPageInkAnnotation<'a> {
    pub(crate) fn from_pdfium(
        document_handle: FPDF_DOCUMENT,
        page_handle: FPDF_PAGE,
        annotation_handle: FPDF_ANNOTATION,
    ) -> Self {
        PdfPageInkAnnotation {
            handle: annotation_handle,
            objects: PdfPageAnnotationObjects::from_pdfium(
                document_handle,
                page_handle,
                annotation_handle,
            ),
            attachment_points: PdfPageAnnotationAttachmentPoints::from_pdfium(annotation_handle),
            lifetime: PhantomData,
        }
    }

    /// Returns a mutable collection of all the page objects in this [PdfPageInkAnnotation].
    #[inline]
    pub fn objects_mut(&mut self) -> &mut PdfPageAnnotationObjects<'a> {
        &mut self.objects
    }

    /// Key patch (TILE_PATCH.md, "Ink strokes"): appends one stroke to this annotation's
    /// `/InkList` through `FPDFAnnot_AddInkStroke()`. Points are in page coordinates (PDF points
    /// from the page's bottom left). Returns the stroke's index in the list.
    pub fn add_ink_stroke(&mut self, points: &[(PdfPoints, PdfPoints)]) -> Result<usize, PdfiumError> {
        if points.is_empty() {
            return Err(PdfiumError::PdfiumLibraryInternalError(PdfiumInternalError::Unknown));
        }
        let points: Vec<FS_POINTF> = points.iter().map(|(x, y)| FS_POINTF { x: x.value, y: y.value }).collect();
        let index = unsafe { self.bindings().FPDFAnnot_AddInkStroke(self.handle, points.as_ptr(), points.len() as _) };
        if index < 0 {
            Err(PdfiumError::PdfiumLibraryInternalError(PdfiumInternalError::Unknown))
        } else {
            Ok(index as usize)
        }
    }
}

impl<'a> PdfPageAnnotationPrivate<'a> for PdfPageInkAnnotation<'a> {
    #[inline]
    fn handle(&self) -> FPDF_ANNOTATION {
        self.handle
    }

    #[inline]
    fn ownership(&self) -> &PdfPageObjectOwnership {
        self.objects_impl().ownership()
    }

    #[inline]
    fn objects_impl(&self) -> &PdfPageAnnotationObjects<'_> {
        &self.objects
    }

    #[inline]
    fn attachment_points_impl(&self) -> &PdfPageAnnotationAttachmentPoints<'_> {
        &self.attachment_points
    }
}

impl<'a> PdfiumLibraryBindingsAccessor<'a> for PdfPageInkAnnotation<'a> {}

#[cfg(feature = "thread_safe")]
unsafe impl<'a> Send for PdfPageInkAnnotation<'a> {}

#[cfg(feature = "thread_safe")]
unsafe impl<'a> Sync for PdfPageInkAnnotation<'a> {}
