set shell := ["node", "tools/recipe.mjs"]
set windows-shell := ["node", "tools/recipe.mjs"]

default:
    help

check:
    check

install:
    install

codegen:
    codegen

parity-fixture:
    parity-fixture

dev:
    dev

down:
    down

integration:
    integration

db-fixture:
    db-fixture

gpu:
    gpu

m1-image:
    m1-image

m1-doctor:
    m1-doctor

m1-models:
    m1-models

m1-licenses:
    m1-licenses

m1-video-check:
    m1-video-check

m1-quality:
    m1-quality

browser:
    browser

watch:
    watch

hooks:
    hooks

help:
    help
