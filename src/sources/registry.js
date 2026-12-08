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
// `Reconnect`, when a source has one, lets whoever created a collection
// connect again once the connection it syncs with is gone.

const configs = new Map();

/**
 * Registers the settings step of a source.
 *
 * @param {string}   type             Source type, as `cortext_sources` keys it.
 * @param {Object}   step
 * @param {Function} step.Config      Component editing the settings, given
 *                                    `{ config, onChange }`.
 * @param {Function} [step.isReady]   Whether the settings can be sent.
 * @param {Function} [step.Reconnect] Component connecting again, given
 *                                    `{ source, onConnected }`, where
 *                                    `source` is the collection's
 *                                    `cortext_source`.
 */
export function registerSourceConfig( type, { Config, isReady, Reconnect } ) {
	configs.set( type, {
		Config,
		isReady: isReady ?? ( () => true ),
		Reconnect: Reconnect ?? null,
	} );
}

/**
 * The settings step of a source, or null when none registered.
 *
 * @param {string} type Source type.
 * @return {?{Config: Function, isReady: Function, Reconnect: ?Function}} The step.
 */
export function getSourceConfig( type ) {
	return configs.get( type ) ?? null;
}
