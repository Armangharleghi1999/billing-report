"""Rules v2 labelling pipeline. See docs/rules-v2-design.md.

    clean (per source) -> find merchant -> spot transfers -> categorise -> choose pot

Until switch-over (phase 3) this runs as a shadow: it writes the new label
columns and a difference report, and the app keeps reading the old ones.
"""
