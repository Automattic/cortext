import { __ } from '@wordpress/i18n';
import { Button, Notice } from '@wordpress/components';
import { useMemo, useRef, useState } from '@wordpress/element';
import { seen as seenIcon, unseen as unseenIcon } from '@wordpress/icons';

import './FormulaConfig.scss';

import { useCollectionFieldsContext } from '../CollectionFieldsContext';
import { fieldTypeLabel } from './fieldTypes';
import { isComposingEvent } from '../../utils/keyboard';
import { titlePropertyLabel } from '../../documents/titleProperty';

// Labels are localized for display, while reference names remain stable parts
// of the formula DSL.
const BUILT_IN_FIELD_DESCRIPTION = __( 'Built-in property', 'cortext' );
const SYSTEM_FIELDS = [
	{
		description: BUILT_IN_FIELD_DESCRIPTION,
		label: __(
			/* translators: Display label only. Formula references keep the canonical name "Title" in English. */
			'Title',
			'cortext'
		),
		referenceName: 'Title',
		type: 'text',
	},
	{
		description: BUILT_IN_FIELD_DESCRIPTION,
		label: __(
			/* translators: Display label only. Formula references keep the canonical name "Created" in English. */
			'Created',
			'cortext'
		),
		referenceName: 'Created',
		type: 'datetime',
	},
	{
		description: BUILT_IN_FIELD_DESCRIPTION,
		label: __(
			/* translators: Display label only. Formula references keep the canonical name "Last edited" in English. */
			'Last edited',
			'cortext'
		),
		referenceName: 'Last edited',
		type: 'datetime',
	},
	{
		description: BUILT_IN_FIELD_DESCRIPTION,
		label: __(
			/* translators: Display label only. Formula references keep the canonical name "Created by" in English. */
			'Created by',
			'cortext'
		),
		referenceName: 'Created by',
		type: 'text',
	},
	{
		description: BUILT_IN_FIELD_DESCRIPTION,
		label: __(
			/* translators: Display label only. Formula references keep the canonical name "Last edited by" in English. */
			'Last edited by',
			'cortext'
		),
		referenceName: 'Last edited by',
		type: 'text',
	},
];

const FORMULA_TYPE_LABELS = {
	alias: __( 'Alias', 'cortext' ),
	field: __( 'Property', 'cortext' ),
	'same type': __( 'Same type', 'cortext' ),
	list: __( 'List', 'cortext' ),
};

function typeLabel( type ) {
	return FORMULA_TYPE_LABELS[ type ] ?? fieldTypeLabel( type ) ?? type;
}

// Formulas can't read person properties yet, nor rollups that give several
// values, which map to a list type instead of a number or a date.
function canReference( field ) {
	if ( field.cortextType === 'person' ) {
		return false;
	}
	if ( field.cortextType !== 'rollup' ) {
		return true;
	}
	return (
		! field.cortextRollupInvalid &&
		[ 'number', 'date', 'datetime' ].includes( field.type )
	);
}

const OPERATORS = [
	'+',
	'-',
	'*',
	'/',
	'%',
	'^',
	'=',
	'!=',
	'>',
	'<',
	'>=',
	'<=',
	'and',
	'or',
	'not',
	'? :',
];
const OPERATOR_WORDS = new Set( [ 'and', 'or', 'not' ] );
const MULTI_CHAR_OPERATORS = [
	'===',
	'!==',
	'==',
	'!=',
	'>=',
	'<=',
	'&&',
	'||',
];
const AUTOCOMPLETE_CONTROL_KEYS = new Set( [
	'ArrowDown',
	'ArrowUp',
	'Enter',
	'Tab',
	'Escape',
] );

const FUNCTION_CATEGORIES = [
	{ key: 'text', title: __( 'Text', 'cortext' ) },
	{ key: 'number', title: __( 'Numbers', 'cortext' ) },
	{ key: 'logic', title: __( 'Conditionals', 'cortext' ) },
	{ key: 'date', title: __( 'Dates', 'cortext' ) },
	{ key: 'list', title: __( 'Lists', 'cortext' ) },
	{ key: 'other', title: __( 'Other', 'cortext' ) },
];

/**
 * A formula function for autocomplete and the reference.
 *
 * @param {Object}  options              Function details.
 * @param {string}  options.signature    How the function is written, like `upper(text)`.
 * @param {string}  options.type         Type of value it returns.
 * @param {string}  options.category     Reference section it belongs to.
 * @param {string}  options.description  What it does.
 * @param {string}  [options.insertText] Text to insert, `name()` by default.
 * @param {string}  [options.reference]  Longer description for the reference.
 * @param {boolean} [options.common]     Whether the short reference lists it.
 * @return {Object} Completion.
 */
function formulaFunction( {
	signature,
	type,
	category,
	description,
	insertText,
	reference,
	common = false,
} ) {
	const label = signature.slice( 0, signature.indexOf( '(' ) );
	const text = insertText ?? `${ label }()`;
	return {
		label,
		signature,
		insertText: text,
		// Inside the parentheses, or after them when there's nothing to fill.
		caretOffset: signature.endsWith( '()' )
			? text.length
			: label.length + 1,
		type,
		category,
		description,
		reference: reference ?? description,
		common,
	};
}

const FORMULA_FUNCTIONS = [
	formulaFunction( {
		signature: 'concat(value, ...)',
		type: 'text',
		category: 'text',
		description: __(
			'Join values into text, or lists into one list.',
			'cortext'
		),
		common: true,
	} ),
	formulaFunction( {
		signature: 'length(value)',
		type: 'number',
		category: 'text',
		description: __(
			'Count the characters of text or the items of a list.',
			'cortext'
		),
		common: true,
	} ),
	formulaFunction( {
		signature: 'upper(text)',
		type: 'text',
		category: 'text',
		description: __( 'Make text uppercase.', 'cortext' ),
		common: true,
	} ),
	formulaFunction( {
		signature: 'lower(text)',
		type: 'text',
		category: 'text',
		description: __( 'Make text lowercase.', 'cortext' ),
		common: true,
	} ),
	formulaFunction( {
		signature: 'trim(text)',
		type: 'text',
		category: 'text',
		description: __( 'Remove spaces at the start and end.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'contains(text, search)',
		insertText: 'contains(, )',
		type: 'checkbox',
		category: 'text',
		description: __( 'Check whether text contains a match.', 'cortext' ),
		common: true,
	} ),
	formulaFunction( {
		signature: 'test(text, pattern)',
		insertText: 'test(, "")',
		type: 'checkbox',
		category: 'text',
		description: __(
			'Check whether text matches a regular expression.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'substring(text, start, end)',
		type: 'text',
		category: 'text',
		description: __(
			'Part of the text, from a position up to another. Positions start at 0.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'replace(text, pattern, replacement)',
		type: 'text',
		category: 'text',
		description: __(
			'Replace the first match of a regular expression.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'replaceAll(text, pattern, replacement)',
		type: 'text',
		category: 'text',
		description: __(
			'Replace every match of a regular expression.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'repeat(text, times)',
		type: 'text',
		category: 'text',
		description: __( 'Repeat text.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'padStart(text, length, padding)',
		type: 'text',
		category: 'text',
		description: __(
			'Fill the start of text until it reaches a length.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'padEnd(text, length, padding)',
		type: 'text',
		category: 'text',
		description: __(
			'Fill the end of text until it reaches a length.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'format(value)',
		type: 'text',
		category: 'text',
		description: __( 'Turn any value into text.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'style(text, style, ...)',
		type: 'text',
		category: 'text',
		description: __(
			"Keep the text as it is. Styles and colors aren't shown yet.",
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'unstyle(text)',
		type: 'text',
		category: 'text',
		description: __( 'Keep the text without styles.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'round(number, decimals)',
		type: 'number',
		category: 'number',
		description: __(
			'Round to a whole number, or to some decimals.',
			'cortext'
		),
		common: true,
	} ),
	formulaFunction( {
		signature: 'ceil(number)',
		type: 'number',
		category: 'number',
		description: __( 'Round up.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'floor(number)',
		type: 'number',
		category: 'number',
		description: __( 'Round down.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'abs(number)',
		type: 'number',
		category: 'number',
		description: __( 'The number without its sign.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'sign(number)',
		type: 'number',
		category: 'number',
		description: __(
			'1 for a positive number, -1 for a negative one, and 0 for zero.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'min(number, ...)',
		type: 'number',
		category: 'number',
		description: __( 'The smallest number.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'max(number, ...)',
		type: 'number',
		category: 'number',
		description: __( 'The largest number.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'sum(number, ...)',
		type: 'number',
		category: 'number',
		description: __( 'Add numbers up.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'mean(number, ...)',
		type: 'number',
		category: 'number',
		description: __( 'The average of numbers.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'median(number, ...)',
		type: 'number',
		category: 'number',
		description: __( 'The middle number.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'add(a, b)',
		type: 'number',
		category: 'number',
		description: __( 'Same as a + b.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'subtract(a, b)',
		type: 'number',
		category: 'number',
		description: __( 'Same as a - b.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'multiply(a, b)',
		type: 'number',
		category: 'number',
		description: __( 'Same as a * b.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'divide(a, b)',
		type: 'number',
		category: 'number',
		description: __( 'Same as a / b.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'mod(a, b)',
		type: 'number',
		category: 'number',
		description: __(
			'What is left after dividing, same as a % b.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'pow(base, exponent)',
		type: 'number',
		category: 'number',
		description: __(
			'Raise a number to a power, same as a ^ b.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'sqrt(number)',
		type: 'number',
		category: 'number',
		description: __( 'Square root.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'cbrt(number)',
		type: 'number',
		category: 'number',
		description: __( 'Cube root.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'exp(number)',
		type: 'number',
		category: 'number',
		description: __( 'e raised to a number.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'ln(number)',
		type: 'number',
		category: 'number',
		description: __( 'Natural logarithm.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'log10(number)',
		type: 'number',
		category: 'number',
		description: __( 'Base-10 logarithm.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'log2(number)',
		type: 'number',
		category: 'number',
		description: __( 'Base-2 logarithm.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'pi()',
		type: 'number',
		category: 'number',
		description: __( 'The number π.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'e()',
		type: 'number',
		category: 'number',
		description: __( 'The number e.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'toNumber(value)',
		type: 'number',
		category: 'number',
		description: __(
			'Turn text, a date, or true and false into a number.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'if(condition, then, else)',
		insertText: 'if(, , )',
		type: 'same type',
		category: 'logic',
		description: __( 'Choose one of two values.', 'cortext' ),
		reference: __(
			/* translators: then, else, and v0 are labels in the canonical formula reference shown alongside this text. */
			'The then and else values must use the same type in v0.',
			'cortext'
		),
		common: true,
	} ),
	formulaFunction( {
		signature: 'ifs(condition, value, ..., else)',
		type: 'same type',
		category: 'logic',
		description: __(
			'The value of the first condition that is true, or the last value.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'empty(value)',
		type: 'checkbox',
		category: 'logic',
		description: __(
			'Check whether a value is empty. 0 and false count as empty.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'equal(a, b)',
		type: 'checkbox',
		category: 'logic',
		description: __( 'Same as a == b.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'unequal(a, b)',
		type: 'checkbox',
		category: 'logic',
		description: __( 'Same as a != b.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'and(a, b)',
		type: 'checkbox',
		category: 'logic',
		description: __(
			/* translators: and is a canonical formula operator and must remain in English. */
			'Same as a and b.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'or(a, b)',
		type: 'checkbox',
		category: 'logic',
		description: __(
			/* translators: or is a canonical formula operator and must remain in English. */
			'Same as a or b.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'let(name, value, formula)',
		insertText: 'let(, , )',
		type: 'same type',
		category: 'logic',
		description: __(
			'Give a value a name to use in the formula after it.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'lets(name, value, ..., formula)',
		type: 'same type',
		category: 'logic',
		description: __(
			'Give several values names to use in the formula after them.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'now()',
		type: 'datetime',
		category: 'date',
		description: __( 'Current date and time.', 'cortext' ),
		common: true,
	} ),
	formulaFunction( {
		signature: 'today()',
		type: 'date',
		category: 'date',
		description: __( 'Current date.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'dateBetween(a, b, "days")',
		insertText: 'dateBetween(, , "days")',
		type: 'number',
		category: 'date',
		description: __( 'Difference between two dates.', 'cortext' ),
		reference: __(
			/* translators: The units are canonical formula unit values and must remain in English. */
			'Difference between two dates. Units: milliseconds, seconds, minutes, hours, days, weeks, months, quarters, years.',
			'cortext'
		),
		common: true,
	} ),
	formulaFunction( {
		signature: 'dateAdd(date, amount, "days")',
		insertText: 'dateAdd(, 1, "days")',
		type: 'same type',
		category: 'date',
		description: __( 'Add time to a date.', 'cortext' ),
		reference: __(
			/* translators: The units are canonical formula unit values and must remain in English. */
			'Add time to a date. Units: minutes, hours, days, weeks, months, quarters, years.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'dateSubtract(date, amount, "days")',
		insertText: 'dateSubtract(, 1, "days")',
		type: 'same type',
		category: 'date',
		description: __( 'Take time away from a date.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'formatDate(date, format)',
		insertText: 'formatDate(, "YYYY-MM-DD")',
		type: 'text',
		category: 'date',
		description: __( 'Format a date as text.', 'cortext' ),
		reference: __(
			/* translators: The date-format tokens are canonical formula syntax and must remain unchanged. */
			'Format a date as text. Tokens: YYYY, YY, Q, MMMM, MMM, MM, M, DD, D, Do, dddd, ddd, HH, H, hh, h, mm, ss, A, Z, W. Put other text in [brackets].',
			'cortext'
		),
		common: true,
	} ),
	formulaFunction( {
		signature: 'parseDate(text)',
		type: 'date',
		category: 'date',
		description: __( 'Read a date from ISO 8601 text.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'dateRange(start, end)',
		type: 'date',
		category: 'date',
		description: __( 'A date range from two dates.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'dateStart(date)',
		type: 'date',
		category: 'date',
		description: __( 'First day of a date range.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'dateEnd(date)',
		type: 'date',
		category: 'date',
		description: __( 'Last day of a date range.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'year(date)',
		type: 'number',
		category: 'date',
		description: __( 'The year.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'month(date)',
		type: 'number',
		category: 'date',
		description: __( 'The month, from 1 to 12.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'week(date)',
		type: 'number',
		category: 'date',
		description: __( 'The ISO week of the year.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'date(date)',
		type: 'number',
		category: 'date',
		description: __( 'The day of the month.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'day(date)',
		type: 'number',
		category: 'date',
		description: __(
			'The day of the week, from 1 for Monday to 7 for Sunday.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'hour(date)',
		type: 'number',
		category: 'date',
		description: __( 'The hour, from 0 to 23.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'minute(date)',
		type: 'number',
		category: 'date',
		description: __( 'The minute, from 0 to 59.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'timestamp(date)',
		type: 'number',
		category: 'date',
		description: __( 'Milliseconds since January 1, 1970.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'fromTimestamp(milliseconds)',
		type: 'datetime',
		category: 'date',
		description: __(
			'The date and time some milliseconds after January 1, 1970.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'split(text, separator)',
		type: 'list',
		category: 'list',
		description: __( 'Split text into a list.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'match(text, pattern)',
		type: 'list',
		category: 'list',
		description: __(
			'Every match of a regular expression, as a list.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'join(list, separator)',
		insertText: 'join(, ", ")',
		type: 'text',
		category: 'list',
		description: __( 'Join the items of a list into text.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'at(list, position)',
		type: 'same type',
		category: 'list',
		description: __(
			'The item at a position. Positions start at 0, and negative ones count from the end.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'first(list)',
		type: 'same type',
		category: 'list',
		description: __( 'The first item.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'last(list)',
		type: 'same type',
		category: 'list',
		description: __( 'The last item.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'slice(list, start, end)',
		type: 'list',
		category: 'list',
		description: __(
			'The items from a position up to another.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'sort(list)',
		type: 'list',
		category: 'list',
		description: __( 'The items in order.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'reverse(list)',
		type: 'list',
		category: 'list',
		description: __( 'The items the other way around.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'unique(list)',
		type: 'list',
		category: 'list',
		description: __( 'The items without repeats.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'flat(list)',
		type: 'list',
		category: 'list',
		description: __( 'The items of lists inside a list.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'includes(list, value)',
		type: 'checkbox',
		category: 'list',
		description: __( 'Check whether a list has a value.', 'cortext' ),
	} ),
	formulaFunction( {
		signature: 'map(list, formula)',
		type: 'list',
		category: 'list',
		description: __(
			/* translators: current and index are canonical formula names and must remain in English. */
			'Run a formula on each item. The formula reads the item as current and its position as index.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'filter(list, condition)',
		type: 'list',
		category: 'list',
		description: __(
			/* translators: current is a canonical formula name and must remain in English. */
			'The items the condition is true for, reading each as current.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'find(list, condition)',
		type: 'same type',
		category: 'list',
		description: __(
			'The first item the condition is true for.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'findIndex(list, condition)',
		type: 'number',
		category: 'list',
		description: __(
			'The position of the first item the condition is true for, or -1.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'some(list, condition)',
		type: 'checkbox',
		category: 'list',
		description: __(
			'Check whether the condition is true for any item.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'every(list, condition)',
		type: 'checkbox',
		category: 'list',
		description: __(
			'Check whether the condition is true for every item.',
			'cortext'
		),
	} ),
	formulaFunction( {
		signature: 'id(document)',
		insertText: 'id()',
		type: 'text',
		category: 'other',
		description: __(
			'The ID of this document, or of a linked one.',
			'cortext'
		),
	} ),
];

const FUNCTION_COMPLETIONS = [
	{
		label: 'prop',
		signature: 'prop("Name")',
		insertText: 'prop("")',
		caretOffset: 'prop("'.length,
		type: 'field',
		description: __( 'Use a value from this document.', 'cortext' ),
	},
	{
		label: 'field',
		signature: 'field("Name")',
		insertText: 'field("")',
		caretOffset: 'field("'.length,
		type: 'alias',
		description: __(
			/* translators: prop() is a canonical formula function name and must remain in English. */
			'Works the same as prop().',
			'cortext'
		),
	},
	...FORMULA_FUNCTIONS,
];

const FUNCTIONS = FORMULA_FUNCTIONS.filter( ( { common } ) => common ).map(
	( { label } ) => `${ label }()`
);

const HIGHLIGHT_FUNCTIONS = new Set(
	FUNCTION_COMPLETIONS.map( ( { label } ) => label.toLowerCase() )
);

function isNameStart( char ) {
	return /[A-Za-z_]/.test( char );
}

function isNamePart( char ) {
	return /[A-Za-z0-9_]/.test( char );
}

function formulaTokens( value ) {
	const tokens = [];
	let index = 0;

	while ( index < value.length ) {
		const char = value[ index ];
		const next = value[ index + 1 ] ?? '';

		if ( /\s/.test( char ) ) {
			const start = index;
			while ( index < value.length && /\s/.test( value[ index ] ) ) {
				index += 1;
			}
			tokens.push( { text: value.slice( start, index ), type: 'plain' } );
			continue;
		}

		if ( char === '"' ) {
			const start = index;
			index += 1;
			while ( index < value.length ) {
				if ( value[ index ] === '\\' ) {
					index += 2;
					continue;
				}
				if ( value[ index ] === '"' ) {
					index += 1;
					break;
				}
				index += 1;
			}
			tokens.push( {
				text: value.slice( start, index ),
				type: /(?:field|prop)\s*\(\s*$/i.test( value.slice( 0, start ) )
					? 'field'
					: 'string',
			} );
			continue;
		}

		if ( /\d/.test( char ) || ( char === '.' && /\d/.test( next ) ) ) {
			const start = index;
			let hasDot = false;
			while ( index < value.length ) {
				const current = value[ index ];
				if ( current === '.' ) {
					// A dot not followed by a digit calls a method, as in `2.pow(3)`.
					if ( hasDot || ! /\d/.test( value[ index + 1 ] ?? '' ) ) {
						break;
					}
					hasDot = true;
					index += 1;
					continue;
				}
				if ( ! /\d/.test( current ) ) {
					break;
				}
				index += 1;
			}
			tokens.push( {
				text: value.slice( start, index ),
				type: 'number',
			} );
			continue;
		}

		if ( isNameStart( char ) ) {
			const start = index;
			index += 1;
			while ( index < value.length && isNamePart( value[ index ] ) ) {
				index += 1;
			}
			const text = value.slice( start, index );
			const lower = text.toLowerCase();
			let lookahead = index;
			while ( /\s/.test( value[ lookahead ] ?? '' ) ) {
				lookahead += 1;
			}
			const isCall = value[ lookahead ] === '(';
			// A name without parentheses is one let() or lets() binds.
			let type = 'plain';
			if ( lower === 'true' || lower === 'false' ) {
				type = 'boolean';
			} else if ( OPERATOR_WORDS.has( lower ) ) {
				type = 'operator';
			} else if ( isCall ) {
				type = HIGHLIGHT_FUNCTIONS.has( lower )
					? 'function'
					: 'unknown';
			}
			tokens.push( { text, type } );
			continue;
		}

		const operator = MULTI_CHAR_OPERATORS.find( ( text ) =>
			value.startsWith( text, index )
		);
		if ( operator ) {
			tokens.push( { text: operator, type: 'operator' } );
			index += operator.length;
			continue;
		}

		if (
			[ '+', '-', '*', '/', '%', '^', '=', '>', '<', '!' ].includes(
				char
			)
		) {
			tokens.push( { text: char, type: 'operator' } );
			index += 1;
			continue;
		}

		if ( [ '(', ')', '[', ']', ',', '.', '?', ':' ].includes( char ) ) {
			tokens.push( { text: char, type: 'punctuation' } );
			index += 1;
			continue;
		}

		tokens.push( { text: char, type: 'unknown' } );
		index += 1;
	}

	if ( value.endsWith( '\n' ) ) {
		tokens.push( { text: ' ', type: 'plain' } );
	}

	return tokens;
}

function isInsideString( value, caret ) {
	let inString = false;
	for ( let index = 0; index < caret; index += 1 ) {
		const char = value[ index ];
		if ( char === '\\' ) {
			index += 1;
			continue;
		}
		if ( char === '"' ) {
			inString = ! inString;
		}
	}
	return inString;
}

function formulaAutocomplete( value, caret ) {
	const before = value.slice( 0, caret );
	const fieldMatch = before.match( /(?:field|prop)\s*\(\s*"([^"]*)$/i );
	if ( fieldMatch ) {
		return {
			kind: 'field',
			start: caret - fieldMatch[ 1 ].length,
			end: caret,
			query: fieldMatch[ 1 ],
		};
	}

	if ( isInsideString( value, caret ) ) {
		return null;
	}

	const functionMatch = before.match(
		/(^|[^A-Za-z0-9_])([A-Za-z_][A-Za-z0-9_]*)$/
	);
	if ( ! functionMatch ) {
		return null;
	}

	return {
		kind: 'function',
		start: caret - functionMatch[ 2 ].length,
		end: caret,
		query: functionMatch[ 2 ],
	};
}

function escapePropName( name ) {
	return name.replaceAll( '\\', '\\\\' ).replaceAll( '"', '\\"' );
}

// The name to read the title by: the collection's own, unless a property goes
// by it, which formulas read first.
function titleReferenceName( fields, titleName ) {
	const isTaken =
		SYSTEM_FIELDS.some(
			( { referenceName } ) => referenceName === titleName
		) || fields.some( ( { label } ) => label === titleName );
	return titleName && ! isTaken ? titleName : 'Title';
}

function uniqueProperties( fields, excludeRecordId, titleName ) {
	const options = SYSTEM_FIELDS.map( ( option ) => ( {
		...option,
		...( option.referenceName === 'Title' && {
			label: titlePropertyLabel( titleName ),
			referenceName: titleReferenceName( fields, titleName ),
		} ),
		typeLabel: typeLabel( option.type ),
	} ) );
	const seen = new Set( [
		'Title',
		...options.map( ( option ) => option.referenceName ),
	] );
	fields.forEach( ( field ) => {
		if (
			field.recordId === excludeRecordId ||
			! field.label ||
			! canReference( field )
		) {
			return;
		}
		if ( seen.has( field.label ) ) {
			return;
		}
		seen.add( field.label );
		// A rollup reads as the number or date it shows.
		const type =
			field.cortextType === 'rollup'
				? field.type
				: field.formulaResultType ?? field.cortextType ?? 'text';
		options.push( {
			label: field.label,
			referenceName: field.label,
			type,
			typeLabel: typeLabel( type ),
		} );
	} );
	return options;
}

export default function FormulaConfig( {
	initialExpression = '',
	isBusy = false,
	onBack,
	onError,
	onSubmit,
	errorMessage = '',
	submitLabel = __( 'Create formula', 'cortext' ),
	backLabel = __( 'Back', 'cortext' ),
	excludeRecordId,
} ) {
	const textareaRef = useRef( null );
	const editorId = useRef(
		`cortext-formula-expression-${ Math.random()
			.toString( 36 )
			.slice( 2 ) }`
	);
	const { collection, fields } = useCollectionFieldsContext();
	const titleName = collection?.meta?.cortext_title_name;
	const [ expression, setExpression ] = useState( initialExpression );
	const [ activeMatch, setActiveMatch ] = useState( null );
	const [ activeIndex, setActiveIndex ] = useState( 0 );
	const [ editorScroll, setEditorScroll ] = useState( {
		left: 0,
		top: 0,
	} );
	const [ isReferenceOpen, setIsReferenceOpen ] = useState( false );

	const properties = useMemo(
		() => uniqueProperties( fields, excludeRecordId, titleName ),
		[ fields, excludeRecordId, titleName ]
	);
	const highlightedTokens = useMemo(
		() => formulaTokens( expression ),
		[ expression ]
	);
	const suggestions = useMemo( () => {
		if ( ! activeMatch ) {
			return [];
		}
		const needle = activeMatch.query.toLowerCase();
		if ( activeMatch.kind === 'function' ) {
			return FUNCTION_COMPLETIONS.filter( ( completion ) =>
				`${ completion.label } ${ completion.signature }`
					.toLowerCase()
					.includes( needle )
			)
				.slice( 0, 8 )
				.map( ( completion ) => ( {
					...completion,
					kind: 'function',
					typeLabel: typeLabel( completion.type ),
				} ) );
		}
		return properties
			.filter( ( property ) =>
				`${ property.label } ${ property.referenceName }`
					.toLowerCase()
					.includes( needle )
			)
			.slice( 0, 8 )
			.map( ( property ) => ( {
				...property,
				kind: 'field',
			} ) );
	}, [ activeMatch, properties ] );

	const syncAutocomplete = ( nextValue, nextCaret ) => {
		const match = formulaAutocomplete( nextValue, nextCaret );
		setActiveMatch( match );
		setActiveIndex( 0 );
	};

	const selectSuggestion = ( suggestion ) => {
		if ( ! activeMatch || ! suggestion ) {
			return;
		}

		let insertText;
		let nextCaret;
		if ( suggestion.kind === 'function' ) {
			insertText = suggestion.insertText;
			nextCaret = activeMatch.start + suggestion.caretOffset;
		} else {
			const escaped = escapePropName( suggestion.referenceName );
			const hasClosingSuffix = expression
				.slice( activeMatch.end )
				.startsWith( '")' );
			const suffix = hasClosingSuffix ? '' : '")';
			insertText = escaped + suffix;
			nextCaret =
				activeMatch.start +
				escaped.length +
				( hasClosingSuffix ? 2 : suffix.length );
		}

		const next =
			expression.slice( 0, activeMatch.start ) +
			insertText +
			expression.slice( activeMatch.end );
		setExpression( next );
		syncAutocomplete( next, nextCaret );
		window.requestAnimationFrame( () => {
			textareaRef.current?.setSelectionRange( nextCaret, nextCaret );
			textareaRef.current?.focus();
		} );
	};

	const submit = async () => {
		if ( isBusy ) {
			return;
		}
		if ( ! expression.trim() ) {
			onError?.( __( 'Enter a formula.', 'cortext' ) );
			return;
		}
		try {
			await onSubmit( expression.trim() );
		} catch ( apiError ) {
			onError?.(
				apiError?.message ||
					__( "Couldn't save the formula.", 'cortext' )
			);
		}
	};

	return (
		<div className="cortext-formula-config">
			{ errorMessage ? (
				<Notice status="error" isDismissible={ false }>
					{ errorMessage }
				</Notice>
			) : null }
			<div className="cortext-formula-config__editor">
				<div className="cortext-formula-config__header">
					<label
						className="components-base-control__label cortext-formula-config__label"
						htmlFor={ editorId.current }
					>
						{ __( 'Formula', 'cortext' ) }
					</label>
					<Button
						className="cortext-formula-config__reference-toggle"
						icon={ isReferenceOpen ? unseenIcon : seenIcon }
						variant="secondary"
						size="small"
						isPressed={ isReferenceOpen }
						label={
							isReferenceOpen
								? __( 'Hide formula reference', 'cortext' )
								: __( 'Show formula reference', 'cortext' )
						}
						onClick={ () =>
							setIsReferenceOpen( ( isOpen ) => ! isOpen )
						}
						aria-expanded={ isReferenceOpen }
					>
						{ __( 'Formula reference', 'cortext' ) }
					</Button>
				</div>
				<div className="cortext-formula-config__input">
					<pre
						className="cortext-formula-config__highlight"
						aria-hidden="true"
					>
						<code
							style={ {
								transform: `translate(${ -editorScroll.left }px, ${ -editorScroll.top }px)`,
							} }
						>
							{ highlightedTokens.map( ( token, index ) => (
								<span
									key={ index }
									className={ `cortext-formula-token cortext-formula-token--${ token.type }` }
								>
									{ token.text }
								</span>
							) ) }
						</code>
					</pre>
					<textarea
						id={ editorId.current }
						ref={ textareaRef }
						className="cortext-formula-config__textarea"
						value={ expression }
						onChange={ ( event ) => {
							const next = event.currentTarget.value;
							setExpression( next );
							syncAutocomplete(
								next,
								event.currentTarget.selectionStart
							);
						} }
						onClick={ ( event ) =>
							syncAutocomplete(
								event.currentTarget.value,
								event.currentTarget.selectionStart
							)
						}
						onKeyUp={ ( event ) => {
							if (
								suggestions.length > 0 &&
								AUTOCOMPLETE_CONTROL_KEYS.has( event.key )
							) {
								return;
							}
							syncAutocomplete(
								event.currentTarget.value,
								event.currentTarget.selectionStart
							);
						} }
						onKeyDown={ ( event ) => {
							if (
								suggestions.length === 0 ||
								isComposingEvent( event )
							) {
								return;
							}
							if ( event.key === 'ArrowDown' ) {
								event.preventDefault();
								setActiveIndex(
									( index ) =>
										( index + 1 ) % suggestions.length
								);
							} else if ( event.key === 'ArrowUp' ) {
								event.preventDefault();
								setActiveIndex(
									( index ) =>
										( index - 1 + suggestions.length ) %
										suggestions.length
								);
							} else if (
								event.key === 'Enter' ||
								event.key === 'Tab'
							) {
								event.preventDefault();
								selectSuggestion(
									suggestions[ activeIndex ] ??
										suggestions[ 0 ]
								);
							} else if ( event.key === 'Escape' ) {
								setActiveMatch( null );
							}
						} }
						onScroll={ ( event ) =>
							setEditorScroll( {
								left: event.currentTarget.scrollLeft,
								top: event.currentTarget.scrollTop,
							} )
						}
						placeholder={ 'prop("Price") + prop("Tax")' }
						rows={ 5 }
						disabled={ isBusy }
						spellCheck="false"
					/>
				</div>
				{ suggestions.length > 0 ? (
					<div
						className="cortext-formula-config__suggestions"
						role="listbox"
					>
						{ suggestions.map( ( suggestion, index ) => (
							<button
								key={ `${ suggestion.kind }-${
									suggestion.referenceName ?? suggestion.label
								}` }
								type="button"
								className={
									'cortext-formula-config__suggestion' +
									( index === activeIndex
										? ' is-active'
										: '' )
								}
								onMouseDown={ ( event ) => {
									event.preventDefault();
									selectSuggestion( suggestion );
								} }
								role="option"
								aria-selected={ index === activeIndex }
							>
								<span className="cortext-formula-config__suggestion-copy">
									<span>
										{ suggestion.signature ??
											suggestion.label }
									</span>
									{ suggestion.description ? (
										<small>
											{ suggestion.description }
										</small>
									) : null }
								</span>
								<code>{ suggestion.typeLabel }</code>
							</button>
						) ) }
					</div>
				) : null }
			</div>
			{ isReferenceOpen ? (
				<div className="cortext-formula-config__reference-panel">
					<FormulaReference />
				</div>
			) : (
				<div className="cortext-formula-config__reference">
					<div>
						<span className="cortext-formula-config__reference-label">
							{ __( 'Properties', 'cortext' ) }
						</span>
						<code>{ 'prop("Name")' }</code>
					</div>
					<div>
						<span className="cortext-formula-config__reference-label">
							{ __( 'Operators', 'cortext' ) }
						</span>
						<span>{ OPERATORS.join( ' ' ) }</span>
					</div>
					<div>
						<span className="cortext-formula-config__reference-label">
							{ __( 'Functions', 'cortext' ) }
						</span>
						<span>{ FUNCTIONS.join( ', ' ) }</span>
					</div>
					<div>
						<span className="cortext-formula-config__reference-label">
							{ __( 'Example', 'cortext' ) }
						</span>
						<code>
							{ 'dateBetween(now(), prop("Created"), "days")' }
						</code>
					</div>
				</div>
			) }
			<div className="cortext-add-field-popover__actions">
				<Button
					variant="tertiary"
					onClick={ onBack }
					disabled={ isBusy }
				>
					{ backLabel }
				</Button>
				<Button
					variant="primary"
					onClick={ submit }
					isBusy={ isBusy }
					disabled={ isBusy || ! expression.trim() }
				>
					{ submitLabel }
				</Button>
			</div>
		</div>
	);
}

function FormulaReference() {
	return (
		<div className="cortext-formula-reference">
			<div className="cortext-formula-reference__header">
				<strong>{ __( 'Formula language', 'cortext' ) }</strong>
				<span>
					{ __(
						/* translators: Technical version identifier for the formula language. */
						'v0',
						'cortext'
					) }
				</span>
			</div>
			<FormulaReferenceSection title={ __( 'Properties', 'cortext' ) }>
				<FormulaReferenceRow
					code={ 'prop("Price")' }
					text={ __( 'Use a value from this document.', 'cortext' ) }
				/>
				<FormulaReferenceRow
					code={ 'field("Price")' }
					text={ __(
						/* translators: prop() is a canonical formula function name and must remain in English. */
						'Works the same as prop().',
						'cortext'
					) }
				/>
				<FormulaReferenceRow
					code={ 'current.prop("Age")' }
					text={ __(
						/* translators: map() and current are canonical formula names and must remain in English. */
						'Read a property of a linked document, like the current one in map().',
						'cortext'
					) }
				/>
				<FormulaReferenceRow
					code={ 'prop("Title")' }
					text={ __(
						/* translators: Title, Created, Last edited, Created by, and Last edited by are canonical formula property names and must remain in English. */
						'Built-in properties: Title, Created, Last edited, Created by, Last edited by.',
						'cortext'
					) }
				/>
				<p>
					{ __(
						'Multi-select and files properties read as lists of text, like ["Poetry", "Essays"]. A relation reads as a list of the linked documents. A formula that ends in a list shows its items joined with commas, and one that ends in a document shows its title. A rollup reads as the number or date it shows; rollups that show several values and person properties aren\'t available yet.',
						'cortext'
					) }
				</p>
			</FormulaReferenceSection>
			<FormulaReferenceSection title={ __( 'Values', 'cortext' ) }>
				<FormulaReferenceRow
					code={ '"hello"' }
					text={ __( 'Text', 'cortext' ) }
				/>
				<FormulaReferenceRow
					code={ '12.5' }
					text={ __( 'Number', 'cortext' ) }
				/>
				<FormulaReferenceRow
					code={ 'true' }
					text={ __( 'True', 'cortext' ) }
				/>
				<FormulaReferenceRow
					code={ 'false' }
					text={ __( 'False', 'cortext' ) }
				/>
			</FormulaReferenceSection>
			<FormulaReferenceSection title={ __( 'Operators', 'cortext' ) }>
				<FormulaReferenceRow
					code={ '+  -  *  /' }
					text={ __(
						'Use +, -, *, and /. The + operator also joins text.',
						'cortext'
					) }
				/>
				<FormulaReferenceRow
					code={ '( ... )' }
					text={ __( 'Group parts of a formula.', 'cortext' ) }
				/>
				<FormulaReferenceRow
					code={ '%  ^' }
					text={ __(
						'What is left after dividing, and raising to a power.',
						'cortext'
					) }
				/>
				<FormulaReferenceRow
					code={ '=  ==  !=  >  <  >=  <=' }
					text={ __(
						/* translators: true and false are canonical formula literals and must remain in English. */
						'Comparisons return true or false.',
						'cortext'
					) }
				/>
				<FormulaReferenceRow
					code={ 'and  or  not' }
					text={ __(
						/* translators: &&, ||, and ! are canonical formula operators and must remain unchanged. */
						'Combine true and false values. &&, ||, and ! work too.',
						'cortext'
					) }
				/>
				<FormulaReferenceRow
					code={ 'a ? b : c' }
					text={ __(
						/* translators: if() is a canonical formula function name and must remain in English. */
						'Same as if(a, b, c).',
						'cortext'
					) }
				/>
				<FormulaReferenceRow
					code={ 'prop("Name").upper()' }
					text={ __(
						/* translators: upper() is a canonical formula function name and must remain in English. */
						'Call a function on a value: the same as upper(prop("Name")).',
						'cortext'
					) }
				/>
			</FormulaReferenceSection>
			{ FUNCTION_CATEGORIES.map( ( { key, title } ) => (
				<FormulaReferenceSection key={ key } title={ title }>
					{ FORMULA_FUNCTIONS.filter(
						( { category } ) => category === key
					).map( ( { signature, reference } ) => (
						<FormulaReferenceRow
							key={ signature }
							code={ signature }
							text={ reference }
						/>
					) ) }
				</FormulaReferenceSection>
			) ) }
		</div>
	);
}

function FormulaReferenceSection( { title, children } ) {
	return (
		<section className="cortext-formula-reference__section">
			<h4>{ title }</h4>
			{ children }
		</section>
	);
}

function FormulaReferenceRow( { code, text } ) {
	return (
		<div className="cortext-formula-reference__row">
			<code>{ code }</code>
			<span>{ text }</span>
		</div>
	);
}
