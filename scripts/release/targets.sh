# Source from the repository root.
unsigned_repo=ibodullosafarovv/Control-Unsigned
source_repo=$(node -p 'require("./package.json").repository.url.match(/github\.com\/(.+)\.git$/)[1]')
signed_repo=$(node -p 'const {owner, repo} = require("./package.json").build.publish.find(target => target.provider === "github"); owner + "/" + repo')
