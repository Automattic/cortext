import {
	Button,
	Dropdown,
	SelectControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalDropdownContentWrapper as DropdownContentWrapper,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalNumberControl as NumberControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
	VisuallyHidden,
} from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { group } from '@wordpress/icons';

import { TITLE_FIELD_ID } from './dataViewColumns';
import { DATE_GRANULARITIES, GROUP_BUCKET_PREFIX } from '../utils/groupBuckets';
import './GroupSettings.scss';

const NONE = '';
const EACH_VALUE = 'each';
const RANGES = 'range';
const DEFAULT_RANGE = { start: 0, end: 100, size: 10 };

/**
 * Whether a table, list or grid can group rows by this field: a property
 * its rows can be sorted by, apart from the title, holding one value. A
 * relation or multi-select holds a list, which would make a group of each
 * combination, and people would show as their user ids.
 *
 * @param {Object} field Field as DataViews takes it.
 * @return {boolean} Whether it can.
 */
export function isGroupableField( field ) {
	return (
		field.enableSorting !== false &&
		field.type !== 'array' &&
		field.cortextFieldType !== 'person' &&
		field.id !== TITLE_FIELD_ID &&
		! field.id.startsWith( GROUP_BUCKET_PREFIX )
	);
}

function isDateField( field ) {
	return field?.type === 'date' || field?.type === 'datetime';
}

/**
 * The range after one of its numbers changes. Moving From past To, or To
 * below From, takes the other end along, keeping the width the range had,
 * so the range always holds at least one group. A size has to stay above
 * zero; an empty or invalid number changes nothing.
 *
 * @param {{start:number,end:number,size:number}} range Current range.
 * @param {'start'|'end'|'size'}                  key   The number edited.
 * @param {string}                                value What was typed.
 * @return {?Object} The new range, or null to keep the current one.
 */
export function movedRange( range, key, value ) {
	const number = value === '' ? NaN : Number( value );
	if ( ! Number.isFinite( number ) ) {
		return null;
	}
	const width = range.end - range.start;
	if ( key === 'size' ) {
		return number > 0 ? { ...range, size: number } : null;
	}
	if ( key === 'start' ) {
		return {
			...range,
			start: number,
			end: number < range.end ? range.end : number + width,
		};
	}
	return {
		...range,
		end: number,
		start: number > range.start ? range.start : number - width,
	};
}

// Picks the property a table, list or grid groups its rows by, how a date
// or number gathers in groups, and which group comes first, in a panel like
// the view options next to it.
export default function GroupSettings( { fields, groupBy, onChange } ) {
	// What's typed in a range field until Enter or leaving the field, so a
	// number typed digit by digit doesn't move the other end on the way,
	// and one that's turned down goes back to the saved number.
	const [ draft, setDraft ] = useState( null );
	const groupFields = fields.filter( isGroupableField );
	if ( groupFields.length === 0 ) {
		return null;
	}
	const field = groupFields.find(
		( candidate ) => candidate.id === groupBy?.field
	);
	const current = field ? groupBy : null;
	const isNumber = field?.type === 'number';
	// A bucket the property's type no longer takes, like a range on a
	// property that became text, goes with the next change.
	const update = ( changes ) => {
		const next = { ...current, ...changes };
		if ( ! isNumber ) {
			delete next.range;
		}
		if ( ! isDateField( field ) ) {
			delete next.granularity;
		}
		onChange( next );
	};
	const range = isNumber ? current?.range ?? null : null;

	const pickField = ( fieldId ) => {
		const picked = groupFields.find(
			( candidate ) => candidate.id === fieldId
		);
		// A date starts with a group per day, so times on the same day
		// share one.
		onChange(
			picked
				? {
						field: fieldId,
						direction: current?.direction ?? 'asc',
						...( isDateField( picked )
							? { granularity: 'day' }
							: {} ),
				  }
				: null
		);
	};
	const commitRange = ( key ) => {
		if ( draft?.key !== key ) {
			return;
		}
		const next = movedRange( range, key, draft.text );
		setDraft( null );
		if ( next ) {
			update( { range: next } );
		}
	};
	const dateLabels = {
		day: __( 'Day', 'cortext' ),
		week: __( 'Week', 'cortext' ),
		month: __( 'Month', 'cortext' ),
		year: __( 'Year', 'cortext' ),
	};

	return (
		<Dropdown
			popoverProps={ { placement: 'bottom-end', offset: 9 } }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					size="compact"
					icon={ group }
					label={
						current
							? sprintf(
									/* translators: %s: the property a view groups by */
									__( 'Group: %s', 'cortext' ),
									field.label
							  )
							: __( 'Group', 'cortext' )
					}
					// Looks pressed while the view is grouped, without
					// announcing the button as a toggle it isn't.
					className={ current ? 'is-pressed' : undefined }
					aria-expanded={ isOpen }
					onClick={ onToggle }
				/>
			) }
			renderContent={ () => (
				<DropdownContentWrapper
					paddingSize="medium"
					className="cortext-group-settings"
				>
					<VStack spacing={ 4 }>
						<SelectControl
							__next40pxDefaultSize
							__nextHasNoMarginBottom
							label={ __( 'Group by', 'cortext' ) }
							value={ current?.field ?? NONE }
							options={ [
								{
									value: NONE,
									label: __( 'Nothing', 'cortext' ),
								},
								...groupFields.map( ( candidate ) => ( {
									value: candidate.id,
									label: candidate.label,
								} ) ),
							] }
							onChange={ pickField }
						/>
						{ isDateField( field ) ? (
							<ToggleGroupControl
								__next40pxDefaultSize
								__nextHasNoMarginBottom
								isBlock
								label={ __( 'One group per', 'cortext' ) }
								value={ current.granularity }
								onChange={ ( granularity ) =>
									update( { granularity } )
								}
							>
								{ DATE_GRANULARITIES.map( ( value ) => (
									<ToggleGroupControlOption
										key={ value }
										value={ value }
										label={ dateLabels[ value ] }
									/>
								) ) }
							</ToggleGroupControl>
						) : null }
						{ isNumber ? (
							<ToggleGroupControl
								__next40pxDefaultSize
								__nextHasNoMarginBottom
								isBlock
								label={ __( 'One group per', 'cortext' ) }
								value={ range ? RANGES : EACH_VALUE }
								onChange={ ( way ) => {
									const next = { ...current };
									if ( way === RANGES ) {
										next.range = range ?? DEFAULT_RANGE;
									} else {
										delete next.range;
									}
									onChange( next );
								} }
							>
								<ToggleGroupControlOption
									value={ EACH_VALUE }
									label={ __( 'Value', 'cortext' ) }
								/>
								<ToggleGroupControlOption
									value={ RANGES }
									label={ __( 'Range', 'cortext' ) }
								/>
							</ToggleGroupControl>
						) : null }
						{ range ? (
							<fieldset className="cortext-group-settings__range">
								<VisuallyHidden as="legend">
									{ __( 'Range', 'cortext' ) }
								</VisuallyHidden>
								<HStack alignment="top" spacing={ 2 }>
									{ [
										[ 'start', __( 'From', 'cortext' ) ],
										[ 'end', __( 'To', 'cortext' ) ],
										[ 'size', __( 'Size', 'cortext' ) ],
									].map( ( [ key, label ] ) => (
										<NumberControl
											key={ key }
											__next40pxDefaultSize
											label={ label }
											step="any"
											value={
												draft?.key === key
													? draft.text
													: range[ key ]
											}
											onChange={ ( value ) =>
												setDraft( {
													key,
													text: value ?? '',
												} )
											}
											onBlur={ () => commitRange( key ) }
											onKeyDown={ ( event ) => {
												if ( event.key === 'Enter' ) {
													commitRange( key );
												}
											} }
										/>
									) ) }
								</HStack>
							</fieldset>
						) : null }
						{ current ? (
							<ToggleGroupControl
								__next40pxDefaultSize
								__nextHasNoMarginBottom
								isBlock
								label={ __( 'Order', 'cortext' ) }
								value={ current.direction ?? 'asc' }
								onChange={ ( direction ) =>
									update( { direction } )
								}
							>
								<ToggleGroupControlOption
									value="asc"
									label={ __( 'Ascending', 'cortext' ) }
								/>
								<ToggleGroupControlOption
									value="desc"
									label={ __( 'Descending', 'cortext' ) }
								/>
							</ToggleGroupControl>
						) : null }
					</VStack>
				</DropdownContentWrapper>
			) }
		/>
	);
}
