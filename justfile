# The package's own binaries come first on PATH, as npm run puts them.
export PATH := justfile_directory() + "/node_modules/.bin:" + env_var("PATH")

# The npm script build, plus the data file that ts0 does not compile.
build:
	ts0 build && node scripts/build-llms.mjs
	cp src/ui/swipe-keyboard-words.bin dist/ui/

# The npm script build:showcase.
build-showcase:
	cd showcase && ts0 build

# The canvas vs SVG render bench, as one self-contained page.
build-bench:
	cd bench && ts0 build

# The npm script test.
test:
	ts0 test
