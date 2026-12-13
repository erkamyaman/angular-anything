# Porting from any framework

`record` and `gate` work on the page as the browser renders it, so the original can be written in anything that runs in Chromium: React, Vue, AngularJS, Blazor WebAssembly, Svelte, jQuery, server-rendered pages. What changes from one framework to the next is how well the agent understands both sides. This page is the part of the workflow that does not depend on the framework: learn the source from its own docs and code, learn Angular from Angular's, ask the user for what neither can tell you, and write down the mapping before porting.

This is step 2 of "Porting workflow" in [llms.txt](https://github.com/erkamyaman/angular-anything/blob/main/llms.txt): do it after starting the original and before writing cases.

## 1. Pin down the source

Read the manifests and lockfiles, not the README: `package.json` and its lockfile, `*.csproj` and `packages.lock.json`, `composer.json`, `Gemfile.lock`, `pom.xml`, `build.gradle`, `requirements.txt`. Write down:

- the framework and its exact version, and the versions of the router, state, forms, data fetching, styling and i18n libraries;
- how it renders: in the browser, on the server, or both (SSR, hydration, server components, Blazor Server or WebAssembly);
- private or internal packages, and the design system.

Open the running original as well. The version in the code and the version on the page can differ.

## 2. Ask the user

Some of what a good port needs is not in the code. Ask once, as a short list, and write the answers into `PORTING.md` next to the port. Ask about:

- **Content:** which text must stay word for word (legal text, help, emails, translations), and which may be rewritten. Real sample content to record with: records, users, files, long and empty lists. Use the user's content; never invent content that ends up in the port.
- **Test data and backend:** a test backend with data that is safe to record, its reset and error switches (see "Backend state and error states" in llms.txt), and test accounts. Credentials stay with the user.
- **Flows:** which user flows matter most, which are dead and can go, and which must keep working on day one.
- **Private code:** internal libraries, a design system, generated API clients, and where their source and docs live.
- **Constraints:** the Angular version to target, browsers, SSR or not, hosting, and any deadline.

Go on with what you have while waiting, and say which steps wait on an answer.

## 3. Learn the source framework from its own sources

Use primary sources at the version in use: the framework's official documentation, and its source code at that release tag (in `node_modules`, the package cache, or its repository). Do not port from memory of a different version. For each topic below, write down how the original's framework behaves and link to the page or file that says so:

- rendering and updates: when the DOM changes after an event, and what batches or delays it;
- state and reactivity: local state, derived values, shared state, effects and their timing;
- components: inputs, outputs and events, children and slots, lifecycle, element references;
- forms: binding, validation, when values are read, what happens on submit;
- routing: routes, parameters, guards, lazy loading, scroll and focus on navigation;
- data: how requests are made, cached, retried and cancelled;
- styling: global and scoped styles, and what the framework adds to the DOM for them;
- the marks the framework leaves in the DOM: attributes, comments, custom properties, wrapper elements;
- i18n, accessibility helpers, error boundaries.

Where the docs are vague and the gate depends on the detail (the order of events, whitespace in templates, when a value is committed), read the framework's source.

## 4. Learn Angular from Angular's sources

Use Angular's own guidance for the version you target (the tool is tested with Angular 22):

- The MCP server of the Angular CLI: `npx @angular/cli mcp` ([setup](https://angular.dev/ai/mcp)). Use `get_best_practices` before writing code, `search_documentation` for each topic of step 3, `list_projects` to read the workspace, `run_target` for build, test and lint, and `devserver_start`, `devserver_wait_for_build` and `devserver_stop` to run the port.
- The best practices file: https://angular.dev/assets/context/best-practices.md, and the docs index for agents: https://angular.dev/llms.txt.
- The style guide: https://angular.dev/style-guide.
- The skills of the Angular team, `angular-developer` and `angular-new-app`: https://github.com/angular/skills (`npx skills add https://github.com/angular/skills`, ask the user first).
- Angular's source at the release tag, https://github.com/angular/angular, where the docs do not settle a behaviour.

## 5. Write the mapping

Before porting, write `MAPPING.md` next to the port: one row per concept the original uses, with the Angular construct that replaces it, a link to each side's docs, and the behaviour that differs. Examples (Solid entries describe Solid 1.x):

| Original | Angular | Watch for |
|---|---|---|
| React `useState`, Vue `ref`, Svelte `$state`, Blazor field plus `StateHasChanged`, AngularJS `$scope` or controller property, Solid `createSignal` or `createStore` | `signal()` | AngularJS digest timing versus signal writes and DOM updates |
| React `useMemo`, Vue `computed`, Svelte `$derived`, Blazor computed property, AngularJS getter or template expression, Solid `createMemo` or a function that reads signals | `computed()` | A getter or expression is not necessarily cached; keep the derivation free of side effects |
| React `useEffect`, Vue `watch`, Svelte `$effect`, Blazor `OnAfterRenderAsync`, AngularJS `$scope.$watch`, Solid `createEffect` with `onCleanup` | `effect()`, `afterRenderEffect()` | The first call, cleanup, and timing relative to rendering; a digest watcher is not an after-render hook; Solid's `createEffect` first runs after the render phase |
| React props, Vue props, Svelte `$props`, Blazor `[Parameter]`, AngularJS component `<` binding, Solid props | `input()` | One-way binding does not copy an object; check which side owns mutations; read Solid props as `props.x` in a reactive scope instead of destructuring them |
| React callbacks, Vue `emit`, Svelte callback props, Blazor `EventCallback`, AngularJS component `&` binding, Solid callback props | `output()` | Preserve which payload fields the parent receives; AngularJS passes named locals to its expression |
| Two-way binding, Vue `v-model`, Svelte `bind:`, Blazor `@bind`, AngularJS `ng-model`, Solid a signal with `value` and `onInput` | `model()`, or a value binding and an input listener | Commit event and timing, including AngularJS `ng-model-options` update triggers and debounce |
| React context, Vue provide/inject, Blazor `[CascadingParameter]` and DI, AngularJS services and `$injector`, Solid `createContext` and `useContext` | `inject()` and providers | Which components share an instance and where it is provided |
| Scoped CSS, CSS modules, Svelte `<style>`, Blazor CSS isolation, AngularJS global styles (no built-in component-scoped CSS), Solid CSS modules | Global styles or `ViewEncapsulation.None` when matching global styles | The gate compares attributes, so `_ngcontent-*` can differ |
| React `cond &&` and `.map()`, Vue `v-if` and `v-for`, Svelte `{#if}` and `{#each}`, Blazor `@if` and `@foreach`, AngularJS `ng-if` and `ng-repeat`, Solid `<Show>`, `<For>`, and `<Index>` | [`@if` and `@for`](https://angular.dev/guide/templates/control-flow) with `track` | Preserve item identity and distinguish removing nodes from hiding them; check any comments or wrappers the source leaves; Solid `<For>` follows item identity, while `<Index>` keeps rows by position |
| React DOM refs with `useRef`, Vue template refs, Svelte `bind:this`, Blazor `@ref`, AngularJS directive or component `$element`, Solid `ref` | [`viewChild()` and `ElementRef`](https://angular.dev/guide/components/queries) | AngularJS `$element` is the host, not a child query; check when an element exists and whether it can disappear |
| React `children`, Vue slots, Svelte slots or snippets, Blazor `RenderFragment`, AngularJS `ng-transclude`, Solid `props.children` and the `children()` helper | [`<ng-content>`](https://angular.dev/guide/components/content-projection) for projection; a template for explicitly deferred content | Preserve fallback and which content is instantiated versus displayed; hiding a projection placeholder does not defer instantiation |
| React `useEffect(..., [])` and its cleanup, Vue `onMounted` and `onUnmounted`, Svelte `onMount` and `onDestroy`, Blazor `OnInitializedAsync` and `Dispose`, AngularJS `$onInit` and `$onDestroy`, Solid `onMount` and `onCleanup` | [Constructor or `ngOnInit`, `afterNextRender()`, `DestroyRef`](https://angular.dev/guide/components/lifecycle) | Whether the original runs it before or after the first render, and in which order parent and child run; this shows in the order of `window.__aa.emit` events and in which element has focus |
| React Router, Vue Router, SvelteKit routes, Blazor `@page` and `NavigationManager`, AngularJS `ngRoute` or ui-router, Solid `@solidjs/router` | [Angular Router](https://angular.dev/guide/routing), [`withComponentInputBinding()`](https://angular.dev/api/router/withComponentInputBinding) for route parameters | The gate compares the URL by its parts, so trailing slashes and hash versus path URLs (`/#/tasks` and `/tasks`) differ; the document title and the focused element after navigation are compared too |
| `fetch` or axios in an effect, TanStack Query, SWR, Blazor `HttpClient`, AngularJS `$http`, Solid `createResource` | [`HttpClient`](https://angular.dev/guide/http), [`httpResource()`](https://angular.dev/guide/http/http-resource) | The body format of a mutation (the tape compares it by its parts) and retries, since a mutation sent once more fails the gate; whether `authorization` or an XSRF header is sent; how many times a read is sent (the summary lists reads sent more or less often) |
| React controlled inputs or React Hook Form, Vue `v-model` with a validation library, Svelte `bind:value`, Blazor `EditForm`, AngularJS `ng-model` inside a `form`, Solid a signal with `value` and `onInput` | [Reactive forms](https://angular.dev/guide/forms/reactive-forms) or [Signal Forms](https://angular.dev/guide/forms/signals/overview) | When validation runs and when error text and `aria-invalid` appear; what submit does with an invalid form; the `ng-valid`, `ng-touched` and other status classes of Reactive forms are compared like any `class` |

Keep the behaviour of the original where Angular guidance and the original disagree: the gate decides. Note each such place in `MAPPING.md` and tell the user.

## 6. Port and gate

Go on with "Porting workflow" in llms.txt: write cases, `record`, port, `gate`. When the gate fails only on attributes, comments or custom properties that the original's framework adds by itself, do not mask them: tell the user and open a [Framework marks issue](https://github.com/erkamyaman/angular-anything/issues/new?template=framework-marks.yml) with the framework, its version and the marks, so the tool can learn to drop them where that framework is proven, as it does for React, Vue, Svelte, Angular, AngularJS, Blazor and Solid.
