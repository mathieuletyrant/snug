// Snug's own lint rules, run by oxlint (.oxlintrc.json).

const ITERATORS = new Set(["map", "flatMap", "filter", "forEach", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "reduce"]);
const MESSAGE = "Name the iteration variable after what it holds (`episodes.map((episode) => …)`); `_` if unused.";
const isSingleLetter = (node) => node?.type === "Identifier" && /^[a-zA-Z]$/.test(node.name);

// GLOSSARY.md's _Avoid_ words that can't mean anything else; the ambiguous ones ("title", "show") stay prose.
const AVOIDED = /scrobble|up ?next|arc ?mode|anime ?mode|global ?number|overall ?number|library ?entry|release ?date|on ?hold|free ?time/i;

export default {
  meta: { name: "snug" },
  rules: {
    // Allowed: `(a, b)` comparators (`sort` is not an iterator here), `let i` counters in classic `for` loops.
    "iteration-names": {
      create(context) {
        const check = (node) => isSingleLetter(node) && context.report({ node, message: MESSAGE });
        const callbackOf = (call, position) => {
          const callback = call.arguments[position];
          if (callback?.type === "ArrowFunctionExpression" || callback?.type === "FunctionExpression") callback.params.forEach(check);
        };
        return {
          CallExpression(call) {
            const callee = call.callee;
            if (callee.type !== "MemberExpression" || callee.property.type !== "Identifier") return;
            if (ITERATORS.has(callee.property.name)) callbackOf(call, 0);
            if (callee.object.type === "Identifier" && callee.object.name === "Array" && callee.property.name === "from") callbackOf(call, 1);
          },
          "ForOfStatement, ForInStatement"(loop) {
            if (loop.left.type === "VariableDeclaration") loop.left.declarations.forEach((declaration) => check(declaration.id));
          },
        };
      },
    },
    "glossary-words": {
      create(context) {
        const check = (node, text) => {
          const found = typeof text === "string" && text.match(AVOIDED);
          if (found) context.report({ node, message: `"${found[0]}" is a word GLOSSARY.md says to avoid: use its term.` });
        };
        return {
          Identifier: (node) => check(node, node.name),
          Literal: (node) => check(node, node.value),
          TemplateElement: (node) => check(node, node.value.cooked),
          JSXText: (node) => check(node, node.value),
        };
      },
    },
  },
};
