import { createContext, useContext } from '@wordpress/element';

// The context object lives apart from its provider so field menus can read
// it without loading the provider's data hooks.
const CollectionFieldsContext = createContext( null );

export default CollectionFieldsContext;

// Whether the surrounding collection is frozen. False outside a provider.
export function useIsSchemaFrozen() {
	return Boolean( useContext( CollectionFieldsContext )?.isSchemaFrozen );
}

// A select's option groups (a Status property's workflow groups). Empty for
// plain selects and outside a provider.
const NO_GROUPS = [];
export function useOptionGroups( recordId ) {
	return (
		useContext( CollectionFieldsContext )?.fieldsByRecordId?.get( recordId )
			?.cortextOptionGroups ?? NO_GROUPS
	);
}
