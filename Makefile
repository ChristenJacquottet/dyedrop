.PHONY: dev check down integration gpu
dev:
	node tools/dev.mjs up
check:
	node tools/check.mjs
down:
	node tools/dev.mjs down
integration:
	node tools/integration.mjs
gpu:
	node tools/dev.mjs gpu
