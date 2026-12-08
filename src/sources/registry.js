// What each source asks for when someone creates a synced collection from it,
// like which repository to sync. Sources register their own step:
//
//     registerSourceConfig( 'github-issues', {
//         Config: ( { config, onChange } ) => …,
//         isReady: ( config ) => Boolean( config.repo ),
//     } );
//
// `Config` edits the settings the server's `Source::check` gets, and
// `isReady` says when they're complete enough to create the collection.

const configs = new Map();

/**
 * Registers the settings step of a source.
 *
 * @param {string}   type           Source type, as `cortext_sources` keys it.
 * @param {Object}   step
 * @param {Function} step.Config    Component editing the settings, given
 *                                  `{ config, onChange }`.
 * @param {Function} [step.isReady] Whether the settings can be sent.
 */
export function registerSourceConfig( type, { Config, isReady } ) {
	configs.set( type, { Config, isReady: isReady ?? ( () => true ) } );
}

/**
 * The settings step of a source, or null when none registered.
 *
 * @param {string} type Source type.
 * @return {?{Config: Function, isReady: Function}} The step.
 */
export function getSourceConfig( type ) {
	return configs.get( type ) ?? null;
}
