# arXiv Submission Checklist

## Files to upload
- `paper.tex` — main LaTeX source
- `paper.bib` — BibTeX bibliography
- Any figure files (add as `fig1.png`, `fig2.png`, etc. and reference with `\includegraphics`)

## Required packages (all standard, available on arXiv TeX Live)
`geometry`, `microtype`, `amsmath`, `amssymb`, `graphicx`, `xcolor`, `booktabs`,
`tabularx`, `listings`, `algorithm2e`, `tikz`, `hyperref`, `fancyhdr`, `titlesec`,
`caption`, `mdframed`, `enumitem`, `authblk`, `setspace`, `lmodern`

## To compile locally
```
pdflatex paper.tex
bibtex paper
pdflatex paper.tex
pdflatex paper.tex
```
Or with latexmk: `latexmk -pdf paper.tex`

## arXiv category
**cs.RO** (Robotics) — primary  
**cs.CV** (Computer Vision and Pattern Recognition) — cross-list

## Before submitting
1. Add real figures (screenshots of the running system) as `fig_pipeline.png`,
   `fig_calibration.png`, `fig_risk.png` and insert `\includegraphics` calls.
2. Replace `arXiv:2025.xxxxx [cs.RO]` in the title block with your actual arXiv ID
   after submission.
3. Fill in the `\affil` line with your correct institutional affiliation.
4. Add an Acknowledgements section if applicable.
5. Remove the `\thispagestyle{plain}` line if you want the header on page 1 too.
