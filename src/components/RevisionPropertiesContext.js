import { createContext, useContext } from '@wordpress/element';

// While a revision is previewed, the property values it stored. `meta` and
// `hydratedMeta` replace the live row's; `previousMeta` is set when changes
// are shown, to mark the properties that differ from the revision before.
// Null outside a revision preview.
const RevisionPropertiesContext = createContext( null );

export const RevisionPropertiesProvider = RevisionPropertiesContext.Provider;

export function useRevisionProperties() {
	return useContext( RevisionPropertiesContext );
}
