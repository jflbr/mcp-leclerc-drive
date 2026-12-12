# Convenience targets; each one just calls the matching npm script.
.PHONY: build check zip plugin

# Plain `make` builds the file to upload in Claude Desktop.
.DEFAULT_GOAL := plugin

build:
	npm run build

check:
	npm run check

# Self-contained plugin zip to upload in Claude Desktop -> leclerc-drive.plugin
zip plugin:
	npm run package:plugin
