import {
	Button,
	Dropdown,
	SelectControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalDropdownContentWrapper as DropdownContentWrapper,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { closeSmall, plus, settings } from '@wordpress/icons';

import FilterValueControl from './FilterValueControl';
import {
	conditionOperators,
	isFilterableField,
	newCondition,
	shownCondition,
	withOperator,
} from '../utils/filterConditions';
import {
	MAX_FILTER_CONDITIONS,
	MAX_FILTER_GROUP_DEPTH,
	changeAtPath,
	countConditions,
	filterBarFilters,
	filterRelation,
	filtersFromRoot,
	isFilterGroup,
	rootFromFilters,
} from '../utils/filterTree';
import './FilterSettings.scss';

function Condition( { filter, fields, path, onChange, onRemove } ) {
	const field = fields.find( ( candidate ) => candidate.id === filter.field );
	const removeButton = (
		<Button
			size="compact"
			className="cortext-filter-settings__remove"
			icon={ closeSmall }
			label={ __( 'Remove condition', 'cortext' ) }
			onClick={ onRemove }
		/>
	);
	// Its property is gone, or can't be filtered any more.
	if ( ! field ) {
		return (
			<div className="cortext-filter-settings__condition">
				<span className="cortext-filter-settings__unknown">
					{ __( 'This property can’t be filtered.', 'cortext' ) }
				</span>
				{ removeButton }
			</div>
		);
	}

	const shown = shownCondition( filter, field );
	const operators = conditionOperators( field );
	return (
		<div
			className="cortext-filter-settings__condition"
			role="group"
			aria-label={ sprintf(
				/* translators: %s: property name */
				__( 'Condition on %s', 'cortext' ),
				field.label
			) }
			data-path={ path.join( '.' ) }
		>
			<SelectControl
				__next40pxDefaultSize
				__nextHasNoMarginBottom
				hideLabelFromVision
				className="cortext-filter-settings__property"
				label={ __( 'Property', 'cortext' ) }
				value={ field.id }
				options={ fields.map( ( candidate ) => ( {
					value: candidate.id,
					label: candidate.label,
				} ) ) }
				onChange={ ( id ) =>
					onChange(
						newCondition(
							fields.find( ( candidate ) => candidate.id === id )
						)
					)
				}
			/>
			<SelectControl
				__next40pxDefaultSize
				__nextHasNoMarginBottom
				hideLabelFromVision
				className="cortext-filter-settings__operator"
				label={ __( 'Condition', 'cortext' ) }
				value={ shown.operator }
				options={ operators }
				onChange={ ( operator ) =>
					onChange( withOperator( shown, field, operator ) )
				}
			/>
			<div className="cortext-filter-settings__value">
				<FilterValueControl
					key={ `${ field.id } ${ shown.operator }` }
					field={ field }
					operator={ shown.operator }
					value={ shown.value }
					onChange={ ( value ) => onChange( { ...shown, value } ) }
				/>
			</div>
			{ removeButton }
		</div>
	);
}

function ConditionGroup( { group, fields, path, canAdd, onChange, onAdd } ) {
	const relation = filterRelation( group );
	const isRoot = path.length === 0;
	const conditions = group.filters.map( ( filter, index ) => {
		const at = [ ...path, index ];
		return isFilterGroup( filter ) ? (
			<ConditionGroup
				key={ index }
				group={ filter }
				fields={ fields }
				path={ at }
				canAdd={ canAdd }
				onChange={ onChange }
				onAdd={ onAdd }
			/>
		) : (
			<Condition
				key={ index }
				filter={ filter }
				fields={ fields }
				path={ at }
				onChange={ ( next ) => onChange( at, () => next ) }
				onRemove={ () => onChange( at, () => null ) }
			/>
		);
	} );
	const addButtons = (
		<HStack justify="flex-start" spacing={ 2 } wrap>
			<Button
				size="compact"
				icon={ plus }
				className="cortext-filter-settings__add"
				disabled={ ! canAdd }
				accessibleWhenDisabled
				onClick={ () => onAdd( path, false ) }
			>
				{ __( 'Add condition', 'cortext' ) }
			</Button>
			{ path.length < MAX_FILTER_GROUP_DEPTH &&
			group.filters.length > 0 ? (
				<Button
					size="compact"
					icon={ plus }
					disabled={ ! canAdd }
					accessibleWhenDisabled
					onClick={ () => onAdd( path, true ) }
				>
					{ __( 'Add group', 'cortext' ) }
				</Button>
			) : null }
			{ isRoot && countConditions( group.filters ) > 1 ? (
				<Button
					size="compact"
					className="cortext-filter-settings__clear"
					onClick={ () => onChange( path, () => null ) }
				>
					{ __( 'Remove all', 'cortext' ) }
				</Button>
			) : null }
		</HStack>
	);

	// One condition alone matches the same either way.
	const match =
		! isRoot || group.filters.length > 1 ? (
			<HStack spacing={ 2 }>
				<SelectControl
					__next40pxDefaultSize
					__nextHasNoMarginBottom
					hideLabelFromVision
					className="cortext-filter-settings__match"
					label={ __( 'Match', 'cortext' ) }
					value={ relation }
					options={ [
						{
							value: 'AND',
							label: __( 'All of these match', 'cortext' ),
						},
						{
							value: 'OR',
							label: __( 'Any of these match', 'cortext' ),
						},
					] }
					onChange={ ( next ) =>
						onChange( path, ( current ) => ( {
							...current,
							relation: next,
						} ) )
					}
				/>
				{ isRoot ? null : (
					<Button
						size="compact"
						className="cortext-filter-settings__remove"
						icon={ closeSmall }
						label={ __( 'Remove group', 'cortext' ) }
						onClick={ () => onChange( path, () => null ) }
					/>
				) }
			</HStack>
		) : null;

	return (
		<VStack
			spacing={ 2 }
			className={ isRoot ? undefined : 'cortext-filter-settings__group' }
			role={ isRoot ? undefined : 'group' }
			aria-label={
				isRoot ? undefined : __( 'Group of conditions', 'cortext' )
			}
			data-path={ isRoot ? undefined : path.join( '.' ) }
		>
			{ match }
			{ conditions }
			{ addButtons }
		</VStack>
	);
}

// The whole filter of a view, groups included. DataViews' filter bar only
// shows one condition per property, all of which have to match; this edits
// those too, along with the ones it can't show.
export default function FilterSettings( { fields, filters, onChange } ) {
	const panelRef = useRef( null );
	const focusedRef = useRef( null );
	// DataViews focuses its own filter button when the last condition its bar
	// shows goes, or becomes one it can't show. That would close the panel.
	useEffect( () => {
		const focused = focusedRef.current;
		if (
			panelRef.current &&
			focused?.isConnected &&
			focused.ownerDocument.activeElement !== focused
		) {
			focused.focus();
		}
	}, [ filters ] );
	const [ focusPath, setFocusPath ] = useState( null );
	useEffect( () => {
		if ( focusPath === null ) {
			return;
		}
		panelRef.current
			?.querySelector(
				focusPath === ''
					? '.cortext-filter-settings__add'
					: `[data-path="${ focusPath }"] .cortext-filter-settings__property select`
			)
			?.focus();
		setFocusPath( null );
	}, [ focusPath ] );

	const filterFields = fields.filter( isFilterableField );
	if ( filterFields.length === 0 ) {
		return null;
	}

	const root = rootFromFilters( filters );
	const count = countConditions( root.filters );
	const isBeyondBar =
		filterBarFilters( filters, fields ).length < ( filters ?? [] ).length;

	const save = ( next ) =>
		onChange( filtersFromRoot( next ?? { relation: 'AND', filters: [] } ) );
	const change = ( path, update ) => {
		const next = changeAtPath( root, path, update );
		save( next );
		// What's removed takes the focus with it.
		if ( countConditions( next?.filters ) < count ) {
			setFocusPath( '' );
		}
	};
	const add = ( path, asGroup ) => {
		let added = newCondition( filterFields[ 0 ] );
		let at = path;
		save(
			changeAtPath( root, path, ( group ) => {
				at = [ ...path, group.filters.length ];
				if ( asGroup ) {
					at.push( 0 );
					// The other way around from the group it goes in, which
					// would match the same without it.
					added = {
						relation:
							filterRelation( group ) === 'OR' ? 'AND' : 'OR',
						filters: [ added ],
					};
				}
				return { ...group, filters: [ ...group.filters, added ] };
			} )
		);
		setFocusPath( at.join( '.' ) );
	};

	return (
		<Dropdown
			popoverProps={ {
				placement: 'bottom-start',
				offset: 9,
				shift: true,
			} }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					size="compact"
					icon={ settings }
					label={
						count > 0
							? sprintf(
									/* translators: %d: number of conditions in a view's filter */
									_n(
										'Advanced filter: %d condition',
										'Advanced filter: %d conditions',
										count,
										'cortext'
									),
									count
							  )
							: __( 'Advanced filter', 'cortext' )
					}
					className={ isBeyondBar ? 'is-pressed' : undefined }
					aria-expanded={ isOpen }
					onClick={ onToggle }
				/>
			) }
			renderContent={ () => (
				<DropdownContentWrapper
					paddingSize="medium"
					className="cortext-filter-settings"
				>
					<div
						ref={ panelRef }
						onFocus={ ( event ) => {
							focusedRef.current = event.target;
						} }
					>
						{ count === 0 ? (
							<p className="cortext-filter-settings__intro">
								{ __(
									'Show only the documents that match your conditions.',
									'cortext'
								) }
							</p>
						) : null }
						<ConditionGroup
							group={ root }
							fields={ filterFields }
							path={ [] }
							canAdd={ count < MAX_FILTER_CONDITIONS }
							onChange={ change }
							onAdd={ add }
						/>
					</div>
				</DropdownContentWrapper>
			) }
		/>
	);
}
