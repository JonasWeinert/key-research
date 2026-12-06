# Review data in R

Take a systematic review's included studies and an analysis's data into R, for your own models
next to the ones Key runs.

```r
install.packages(c("httr2", "jsonlite", "metafor"))
install.packages("packages/clients/r", repos = NULL, type = "source")
```

## Connect

```r
library(keyapi)
key <- key_client()                        # KEY_API_TOKEN; KEY_WORKSPACE by name or id
if (is.na(key$token)) key_pair(key, "R analysis")   # Key asks you to allow it; store the token
```

## The review and its studies

```r
reviews <- key_review_list(key)
review <- reviews[reviews$title == "Exercise for low back pain", ]
export <- key_review_studies_export(key, reviewId = review$id, format = "csv", which = "included")
studies <- read.csv(text = export$content)
```

`review.studies.export` answers the export as Key writes it: `filename`, `mime` and the file's
`content`.

## An analysis, as data and scripts

`review.analysis.export` writes the analysis's data and Key's R or Python script to the
workspace's `Analysis/<review>/` folder, so you can run it, change it and run Key's own
version beside it:

```r
spec <- key_review_get(key, reviewId = review$id)
analysis <- spec$analyses[1, ]
project <- key_review_analysis_export(key, reviewId = review$id, analysisId = analysis$id, runner = "r")

# Key's result for the same analysis, to compare with yours.
result <- key_review_analysis_result(key, reviewId = review$id, analysisId = analysis$id, runner = "key")
result$pooled          # estimate, ci, p; also result$heterogeneity, result$studies
```

## Follow changes

```r
key_events(key, function(e) {
  if (identical(e$type, "change")) message("Changed: ", e$data$name)
  TRUE                                    # keep listening; return FALSE to stop
})
```
