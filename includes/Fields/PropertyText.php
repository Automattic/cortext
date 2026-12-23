<?php
/**
 * Turns a row's property values into display text, and into the markup an
 * inline property reference shows.
 *
 * The editor formats the same values in `src/utils/propertyText.js` and
 * `src/utils/propertyMarkup.js`. Both sides run `tests/fixtures/property-text.json`
 * and `tests/fixtures/property-markup.json`, so a change to one side needs the
 * same change on the other.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Fields;

defined( 'ABSPATH' ) || exit;

use Cortext\Editor\DocumentIconBlock;
use Cortext\FieldValues\UrlTitle;
use Cortext\OptionPalette;
use Cortext\PostType\Field;
use Cortext\RemoteIcon;
use Cortext\Rest\RowsController;
use DateTimeZone;
use IntlDateFormatter;
use IntlDatePatternGenerator;
use NumberFormatter;
use WP_Post;

final class PropertyText {

	/**
	 * Class of the linked site's icon in a URL property.
	 */
	public const SITE_ICON_CLASS = 'cortext-property__site-icon';

	/**
	 * Keys for the system fields every row has, in the order the editor lists them.
	 */
	public const SYSTEM_KEYS = array( 'created_at', 'created_by', 'modified_at', 'modified_by' );

	private const FORMULA_RESULT_TYPES       = array( 'text', 'number', 'date', 'datetime', 'checkbox' );
	private const ROLLUP_VALUE_AGGREGATORS   = array( 'show_original', 'show_unique' );
	private const ROLLUP_DATE_AGGREGATORS    = array( 'earliest', 'latest' );
	private const ROLLUP_PERCENT_AGGREGATORS = array( 'percent_empty', 'percent_not_empty', 'percent_checked', 'percent_unchecked' );
	private const SYSTEM_DATE_KEYS           = array( 'created_at', 'modified_at' );
	private const MAX_DECIMALS               = 6;
	private const DEFAULT_DECIMAL_PRECISION  = 3;

	/**
	 * Typed row values, cached per reader and row for the current request.
	 *
	 * @var array<string,array|null>
	 */
	private array $rows = array();

	public function __construct( private RowsController $rows_controller = new RowsController() ) {}

	/**
	 * Display text for one of a row's properties, or '' when the row has no
	 * such property or the value is empty.
	 *
	 * @param int    $row_id Row post ID.
	 * @param string $key    Field post ID, or one of `SYSTEM_KEYS`.
	 * @param bool   $raw    Return the stored value without locale formatting,
	 *                       for attributes such as an image URL or ID.
	 */
	public function for_row( int $row_id, string $key, bool $raw = false ): string {
		$values = $this->typed_values( $row_id );
		if ( null === $values ) {
			return '';
		}

		if ( in_array( $key, self::SYSTEM_KEYS, true ) ) {
			$value = $values['system'][ $key ] ?? '';
			if ( $raw || '' === $value || ! in_array( $key, self::SYSTEM_DATE_KEYS, true ) ) {
				return (string) $value;
			}
			// Shown like the properties panel shows them.
			return self::format( $value, array( 'type' => 'datetime' ) );
		}

		$entry = $this->field_value( $values, $key );
		if ( null === $entry ) {
			return '';
		}
		[ $value, $config ] = $entry;

		return $raw ? self::raw_text( $value, $config ) : self::format( $value, $config );
	}

	/**
	 * Markup for one of a row's properties, drawn like the properties panel:
	 * options as colored chips, relations as reference chips, checkboxes as a
	 * check and URLs as links. '' when the row has no such property or the
	 * value is empty.
	 *
	 * @param int    $row_id         Row post ID.
	 * @param string $key            Field post ID, or one of `SYSTEM_KEYS`.
	 * @param bool   $link_relations Whether related documents readers can
	 *                               open link to their pages and show their icon,
	 *                               as on a row's published page, where web
	 *                               links also show their site's icon; saved
	 *                               snapshots never do.
	 */
	public function markup_for_row( int $row_id, string $key, bool $link_relations = false ): string {
		if ( in_array( $key, self::SYSTEM_KEYS, true ) ) {
			return self::escape_text( $this->for_row( $row_id, $key ) );
		}
		$values = $this->typed_values( $row_id );
		$entry  = null === $values ? null : $this->field_value( $values, $key );
		return null === $entry ? '' : self::format_markup( $entry[0], $entry[1] + array( 'link_relations' => $link_relations ) );
	}

	/**
	 * What the editor saves for a reference to one of a row's properties: the
	 * value's markup, or the property's name and an empty flag when there's
	 * no value, since the editor drops a reference with no text. Follows
	 * `propertySnapshot` in `src/components/mention/propertySnapshot.js`,
	 * except that the name is the property's own: the editor adds the
	 * collection when two share a name, and rewrites it when the row opens.
	 * Null when the row has no such property.
	 *
	 * @param int    $row_id Row post ID.
	 * @param string $key    Field post ID, or one of `SYSTEM_KEYS`.
	 * @return array{html: string, empty: bool}|null
	 */
	public function snapshot_for_row( int $row_id, string $key ): ?array {
		if ( ! in_array( $key, self::SYSTEM_KEYS, true ) ) {
			$values = $this->typed_values( $row_id );
			if ( null === $values || null === $this->field_value( $values, $key ) ) {
				return null;
			}
		}
		$label = self::name_for( $key );

		$html = $this->markup_for_row( $row_id, $key );
		return '' === $html
			? array(
				'html'  => self::escape_text( $label ),
				'empty' => true,
			)
			: array(
				'html'  => $html,
				'empty' => false,
			);
	}

	/**
	 * A property's current name: its field's title, or a system property's
	 * name. Empty when the key isn't a property, so another post's title
	 * never shows as one.
	 *
	 * @param string $key Field post ID, or one of `SYSTEM_KEYS`.
	 */
	public static function name_for( string $key ): string {
		if ( in_array( $key, self::SYSTEM_KEYS, true ) ) {
			return self::system_label( $key );
		}
		$field_id = (int) $key;
		return $field_id > 0 && Field::POST_TYPE === get_post_type( $field_id )
			? (string) get_post_field( 'post_title', $field_id )
			: '';
	}

	/**
	 * The name of a system property, as the editor's `systemFields()` calls it.
	 *
	 * @param string $key One of `SYSTEM_KEYS`.
	 */
	private static function system_label( string $key ): string {
		return match ( $key ) {
			'created_at'  => __( 'Created', 'cortext' ),
			'created_by'  => __( 'Created by', 'cortext' ),
			'modified_at' => __( 'Last edited', 'cortext' ),
			default       => __( 'Last edited by', 'cortext' ),
		};
	}

	/**
	 * Builds the markup for a typed value. Mirrors `formatPropertyMarkup` in
	 * `src/utils/propertyMarkup.js`, except for `link_relations`, which only
	 * the published page asks for.
	 *
	 * @param mixed $value  Typed value, as found in `cortext_hydrated_meta`.
	 * @param array $config `type` (display type), optional `format`, `elements`
	 *                      and `link_relations`.
	 */
	public static function format_markup( mixed $value, array $config ): string {
		$type = (string) ( $config['type'] ?? 'text' );

		if ( 'checkbox' === $type && ! is_array( $value ) ) {
			$checked = self::is_checked( $value ?? '' );
			// The Yes/No stays in the text, visually hidden, so feeds, excerpts
			// and screen readers still read it.
			return sprintf(
				'<span class="cortext-property__check%1$s"><span class="cortext-property__hidden">%2$s</span></span>',
				$checked ? ' is-checked' : '',
				self::escape_text( $checked ? __( 'Yes', 'cortext' ) : __( 'No', 'cortext' ) )
			);
		}

		if ( null === $value || '' === $value ) {
			return '';
		}

		if ( 'select' === $type || 'multiselect' === $type ) {
			$chips = array();
			foreach ( is_array( $value ) ? $value : array( $value ) as $entry ) {
				if ( null !== $entry && '' !== $entry ) {
					$chips[] = self::chip( (string) $entry, $config['elements'] ?? array() );
				}
			}
			return implode( ' ', $chips );
		}

		if ( 'relation' === $type ) {
			$chips = array();
			foreach ( is_array( $value ) ? $value : array() as $ref ) {
				$title = is_array( $ref ) ? (string) ( $ref['title']['raw'] ?? '' ) : '';
				$title = self::escape_text( '' === $title ? __( '(untitled)', 'cortext' ) : $title );
				// A document readers can open is a link to its page.
				$link    = ! empty( $config['link_relations'] ) && is_array( $ref ) ? (string) ( $ref['link'] ?? '' ) : '';
				$chips[] = '' === $link
					? '<span class="cortext-property__relation">' . $title . '</span>'
					: '<a class="cortext-property__relation" href="' . esc_url( $link ) . '">' . self::relation_icon( (string) ( $ref['icon'] ?? '' ) ) . $title . '</a>';
			}
			return implode( ' ', $chips );
		}

		if ( 'files' === $type ) {
			$links = array();
			foreach ( is_array( $value ) ? $value : array() as $file ) {
				$name = is_array( $file ) ? (string) ( $file['filename'] ?? '' ) : '';
				if ( '' === $name ) {
					continue;
				}
				$url     = (string) ( $file['url'] ?? '' );
				$links[] = '' === $url ? self::escape_text( $name ) : self::link( $url, $name );
			}
			return implode( ', ', $links );
		}

		// Rollups that show the original values: one piece per value, like the
		// text version joins them. A date range is a `start`/`end` map, not a
		// list, and reads as text below.
		if ( is_array( $value ) && array_is_list( $value ) ) {
			$pieces = array();
			foreach ( $value as $entry ) {
				$piece = self::format_markup( $entry, $config );
				if ( '' !== $piece ) {
					$pieces[] = $piece;
				}
			}
			return implode( ', ', $pieces );
		}

		if ( 'url' === $type && is_string( $value ) && 1 === preg_match( '#^https?://#i', trim( $value ) ) ) {
			$url = trim( $value );
			// A rollup's links have no config of their own and show as stored.
			if ( false !== ( $config['format']['full_address'] ?? true ) ) {
				return self::link( $url, $url );
			}
			$icon = empty( $config['link_relations'] ) ? '' : RemoteIcon::markup( (string) ( $config['url_icon'] ?? '' ), self::SITE_ICON_CLASS );
			return self::link( $url, UrlTitle::label( $url, (string) ( $config['url_title'] ?? '' ) ), $url, $icon );
		}

		if ( 'phone' === $type && is_scalar( $value ) ) {
			// Dials the digits, like the panel's phone link.
			$phone    = trim( (string) $value );
			$dialable = (string) preg_replace( '/[^\d+]/', '', $phone );
			if ( 1 === preg_match( '/\d/', $dialable ) ) {
				return sprintf(
					'<a class="cortext-property__link" href="%1$s">%2$s</a>',
					esc_url( 'tel:' . $dialable ),
					self::escape_text( $phone )
				);
			}
		}

		$text = self::format( $value, $config );
		return '' === $text ? '' : self::escape_text( $text );
	}

	/**
	 * A link that opens elsewhere, like the panel's links, so a click in the
	 * editor doesn't navigate the canvas away.
	 *
	 * @param string $url   Link target.
	 * @param string $label Link text.
	 * @param string $title Shown on hover, when the text isn't the address.
	 * @param string $icon  Markup of an icon before the text.
	 */
	private static function link( string $url, string $label, string $title = '', string $icon = '' ): string {
		return sprintf(
			'<a class="cortext-property__link" href="%1$s"%3$s target="_blank" rel="noopener noreferrer">%4$s%2$s</a>',
			esc_url( $url ),
			self::escape_text( $label ),
			'' === $title ? '' : ' title="' . esc_attr( $title ) . '"',
			$icon
		);
	}

	/**
	 * Finds a field's typed value and display config in a row's values.
	 *
	 * @param array  $values Row values from `typed_values()`.
	 * @param string $key    Field post ID.
	 * @return array{0:mixed,1:array}|null
	 */
	private function field_value( array $values, string $key ): ?array {
		$field_id = ctype_digit( $key ) ? (int) $key : 0;
		if ( $field_id < 1 || ! array_key_exists( $field_id, $values['fields'] ) ) {
			return null;
		}
		// Relations and rollups already follow the read rule of a data view:
		// a published related collection shows its rows to everyone.
		$config = self::config_for_field( $field_id );
		if ( isset( $values['url_titles'][ $field_id ] ) ) {
			$config['url_title'] = $values['url_titles'][ $field_id ]['title'];
			$config['url_icon']  = $values['url_titles'][ $field_id ]['icon'];
		}
		return array( $values['fields'][ $field_id ], $config );
	}

	/**
	 * A related document's icon on its chip, as `RelationIcon` draws it.
	 *
	 * @param string $icon Stored icon, as JSON, or '' for the page.
	 */
	private static function relation_icon( string $icon ): string {
		$decoded = json_decode( $icon, true );
		$image   = is_array( $decoded ) ? DocumentIconBlock::icon_markup( $decoded ) : '';
		return sprintf(
			'<span class="cortext-relation-icon" aria-hidden="true">%s</span>',
			'' === $image ? '<span class="cortext-relation-icon__page"></span>' : $image
		);
	}

	/**
	 * Escapes text for markup. Text properties are saved HTML-encoded, so
	 * decode first to keep `a &lt; b` from turning into `a &amp;lt; b`.
	 *
	 * @param string $text Display text.
	 */
	private static function escape_text( string $text ): string {
		return esc_html( html_entity_decode( $text, ENT_QUOTES | ENT_HTML5, 'UTF-8' ) );
	}

	private static function chip( string $value, array $elements ): string {
		$label = $value;
		$color = '';
		foreach ( $elements as $element ) {
			if ( is_array( $element ) && (string) ( $element['value'] ?? '' ) === $value ) {
				$label = (string) ( $element['label'] ?? $element['value'] );
				$color = (string) ( $element['color'] ?? '' );
				break;
			}
		}
		$color = OptionPalette::display_color( $color, $label );
		return sprintf(
			'<span class="cortext-chip cortext-chip--%1$s">%2$s</span>',
			'default' === $color ? 'neutral' : $color,
			self::escape_text( $label )
		);
	}

	/**
	 * Formats a typed value for display.
	 *
	 * @param mixed $value  Typed value, as found in `cortext_hydrated_meta`.
	 * @param array $config `type` (display type), optional `format` and `elements`.
	 */
	public static function format( mixed $value, array $config ): string {
		$type = (string) ( $config['type'] ?? 'text' );

		// An unset checkbox is unchecked, not empty.
		if ( 'checkbox' === $type && ! is_array( $value ) ) {
			return self::is_checked( $value ?? '' ) ? __( 'Yes', 'cortext' ) : __( 'No', 'cortext' );
		}

		if ( null === $value || '' === $value ) {
			return '';
		}

		if ( 'rollup-date-range' === $type ) {
			return self::format_date_range( $value, $config['format'] ?? array() );
		}

		if ( 'relation' === $type ) {
			$titles = array();
			foreach ( is_array( $value ) ? $value : array() as $ref ) {
				$title    = is_array( $ref ) ? (string) ( $ref['title']['raw'] ?? '' ) : '';
				$titles[] = '' === $title ? __( '(untitled)', 'cortext' ) : $title;
			}
			return implode( ', ', $titles );
		}

		if ( 'person' === $type ) {
			// One person, as a rollup lists them, or a list of them.
			$people = is_array( $value ) && isset( $value['name'] ) ? array( $value ) : $value;
			$names  = array();
			foreach ( is_array( $people ) ? $people : array() as $person ) {
				if ( is_array( $person ) && '' !== (string) ( $person['name'] ?? '' ) ) {
					$names[] = (string) $person['name'];
				}
			}
			return implode( ', ', $names );
		}

		if ( 'files' === $type ) {
			$names = array();
			foreach ( is_array( $value ) ? $value : array() as $file ) {
				if ( is_array( $file ) && '' !== (string) ( $file['filename'] ?? '' ) ) {
					$names[] = (string) $file['filename'];
				}
			}
			return implode( ', ', $names );
		}

		if ( is_array( $value ) ) {
			$scalar_config = 'multiselect' === $type ? array( 'type' => 'select' ) + $config : $config;
			$parts         = array();
			foreach ( $value as $item ) {
				$text = self::format( $item, $scalar_config );
				if ( '' !== $text ) {
					$parts[] = $text;
				}
			}
			return implode( ', ', $parts );
		}

		switch ( $type ) {
			case 'number':
				return self::format_number( $value, $config['format'] ?? array() );
			case 'date':
			case 'datetime':
				// A date can be a range, `start/end`.
				$parts = DateValue::parse( $value, $type );
				return null !== $parts && null !== $parts['end']
					? self::format_range( $parts['start'], $parts['end'], $type, $config['format'] ?? array() )
					: self::format_date( (string) $value, $type, $config['format'] ?? array() );
			case 'unique_id':
				$prefix = (string) ( $config['format']['id_prefix'] ?? '' );
				return '' === $prefix ? (string) $value : "{$prefix}-{$value}";
			case 'select':
			case 'multiselect':
				return self::option_label( (string) $value, $config['elements'] ?? array() );
			default:
				return is_scalar( $value ) ? trim( (string) $value ) : '';
		}
	}

	/**
	 * Builds the `format()` config for a stored field, the way the editor's
	 * `mapField` does in `src/hooks/fieldMapping.js`.
	 *
	 * @param int $field_id Field post ID.
	 * @return array{type:string,format?:array,elements?:array}
	 */
	public static function config_for_field( int $field_id ): array {
		$type = (string) get_post_meta( $field_id, 'type', true );

		if ( 'formula' === $type ) {
			$result = (string) get_post_meta( $field_id, 'formula_result_type', true );
			return array( 'type' => in_array( $result, self::FORMULA_RESULT_TYPES, true ) ? $result : 'text' );
		}

		if ( 'rollup' === $type ) {
			return self::rollup_config( $field_id );
		}

		$config = array( 'type' => '' === $type ? 'text' : $type );
		if ( 'number' === $type ) {
			$config['format'] = self::json_meta( $field_id, 'number_format' );
		} elseif ( 'date' === $type || 'datetime' === $type ) {
			$config['format'] = self::json_meta( $field_id, 'date_format' );
		} elseif ( 'select' === $type || 'multiselect' === $type ) {
			$config['elements'] = self::json_meta( $field_id, 'options' );
		} elseif ( 'unique_id' === $type ) {
			$config['format'] = array( 'id_prefix' => (string) get_post_meta( $field_id, 'id_prefix', true ) );
		} elseif ( UrlTitle::TYPE === $type ) {
			$config['format'] = array( 'full_address' => ! UrlTitle::is_shown( $field_id ) );
		}
		return $config;
	}

	private function typed_values( int $row_id ): ?array {
		// Which properties there are depends on who reads them.
		$key = get_current_user_id() . ":{$row_id}";
		if ( ! array_key_exists( $key, $this->rows ) ) {
			$post               = get_post( $row_id );
			$this->rows[ $key ] = $post instanceof WP_Post
				? $this->rows_controller->typed_values_for_row( $post )
				: null;
		}
		return $this->rows[ $key ];
	}

	private static function rollup_config( int $field_id ): array {
		$aggregator  = (string) get_post_meta( $field_id, 'rollup_aggregator', true );
		$aggregator  = '' === $aggregator ? 'count' : $aggregator;
		$target_type = (string) get_post_meta( $field_id, 'rollup_target_type', true );

		$format = array();
		if ( 'number' === $target_type ) {
			$format = self::json_meta( $field_id, 'rollup_target_number_format' );
		} elseif ( 'date' === $target_type || 'datetime' === $target_type ) {
			$format = self::json_meta( $field_id, 'rollup_target_date_format' );
		}
		if ( in_array( $aggregator, self::ROLLUP_PERCENT_AGGREGATORS, true ) ) {
			$format['style']    = 'percent';
			$format['decimals'] = $format['decimals'] ?? 0;
		}
		$format['rollup_target_type'] = $target_type;

		if ( 'date_range' === $aggregator ) {
			$type = 'rollup-date-range';
		} elseif ( in_array( $aggregator, self::ROLLUP_VALUE_AGGREGATORS, true ) ) {
			// Titles read as text.
			$type = '' === $target_type || Field::ROLLUP_TITLE_TARGET === $target_type ? 'text' : $target_type;
			$type = 'select' === $type ? 'multiselect' : $type;
		} elseif ( in_array( $aggregator, self::ROLLUP_DATE_AGGREGATORS, true ) ) {
			$type = 'datetime' === $target_type ? 'datetime' : 'date';
		} else {
			$type = 'number';
		}

		return array(
			'type'     => $type,
			'format'   => $format,
			'elements' => self::json_meta( $field_id, 'rollup_target_options' ),
		);
	}

	private static function json_meta( int $field_id, string $key ): array {
		$decoded = json_decode( (string) get_post_meta( $field_id, $key, true ), true );
		return is_array( $decoded ) ? $decoded : array();
	}

	private static function raw_text( mixed $value, array $config ): string {
		if ( is_array( $value ) ) {
			return 'relation' === $config['type'] ? '' : implode( ', ', array_map( 'strval', array_filter( $value, 'is_scalar' ) ) );
		}
		if ( is_bool( $value ) ) {
			return $value ? '1' : '';
		}
		return is_scalar( $value ) ? trim( (string) $value ) : '';
	}

	private static function is_checked( mixed $value ): bool {
		return is_bool( $value ) ? $value : in_array( strtolower( trim( (string) $value ) ), array( '1', 'true', 'yes', 'on' ), true );
	}

	private static function option_label( string $value, array $elements ): string {
		foreach ( $elements as $element ) {
			if ( is_string( $element ) && $element === $value ) {
				return $element;
			}
			if ( is_array( $element ) && (string) ( $element['value'] ?? '' ) === $value ) {
				return (string) ( $element['label'] ?? $element['value'] );
			}
		}
		return $value;
	}

	private static function format_date_range( mixed $value, array $format ): string {
		if ( ! is_array( $value ) ) {
			return '';
		}
		$type = 'datetime' === ( $format['rollup_target_type'] ?? '' ) ? 'datetime' : 'date';
		return self::format_range( (string) ( $value['start'] ?? '' ), (string) ( $value['end'] ?? '' ), $type, $format );
	}

	/**
	 * Mirrors `formatDateRangeValue` in `src/components/EditableCell.js`: both
	 * ends, or the start day with only the end time when both fall on it.
	 *
	 * @param string $start  Range start.
	 * @param string $end    Range end.
	 * @param string $type   `date` or `datetime`.
	 * @param array  $format Stored `date_format` config.
	 */
	private static function format_range( string $start, string $end, string $type, array $format ): string {
		$from = '' === $start ? '' : self::format_date( $start, $type, $format );
		$to   = '' === $end ? '' : self::format_date( $end, $type, $format );
		if ( '' === $from || '' === $to || $from === $to ) {
			return '' !== $from ? $from : $to;
		}
		$show_time = (bool) ( $format['time'] ?? 'datetime' === $type );
		$day_only  = array( 'time' => false ) + $format;
		if ( $show_time && self::format_date( $start, $type, $day_only ) === self::format_date( $end, $type, $day_only ) ) {
			return "{$from} - " . self::format_date( $end, $type, $format, true );
		}
		return "{$from} - {$to}";
	}
	/**
	 * Mirrors `formatNumberValue` in `src/components/EditableCell.js`.
	 *
	 * @param mixed $value  Number.
	 * @param array $format Stored `number_format` config.
	 */
	private static function format_number( mixed $value, array $format ): string {
		if ( ! is_numeric( $value ) ) {
			return (string) $value;
		}
		$number   = (float) $value;
		$style    = (string) ( $format['style'] ?? 'plain' );
		$decimals = isset( $format['decimals'] ) && is_numeric( $format['decimals'] )
			? max( 0, min( self::MAX_DECIMALS, (int) $format['decimals'] ) )
			: null;
		$currency = (string) ( $format['currency'] ?? '' );
		$currency = '' === $currency ? 'USD' : $currency;

		if ( class_exists( NumberFormatter::class ) ) {
			$intl_style = match ( $style ) {
				'percent'  => NumberFormatter::PERCENT,
				'currency' => NumberFormatter::CURRENCY,
				default    => NumberFormatter::DECIMAL,
			};
			$formatter = new NumberFormatter( get_locale(), $intl_style );
			if ( 'percent' !== $style && 'currency' !== $style ) {
				$formatter->setAttribute( NumberFormatter::GROUPING_USED, 'comma' === $style ? 1 : 0 );
			}
			if ( null !== $decimals ) {
				$formatter->setAttribute( NumberFormatter::MIN_FRACTION_DIGITS, $decimals );
				$formatter->setAttribute( NumberFormatter::MAX_FRACTION_DIGITS, $decimals );
			}
			$text = 'currency' === $style
				? $formatter->formatCurrency( $number, $currency )
				: $formatter->format( $number );
			if ( false !== $text ) {
				return $text;
			}
		}

		// Without intl, get close with WordPress's locale number format.
		global $wp_locale;
		$decimal_point = $wp_locale->number_format['decimal_point'] ?? '.';
		$thousands     = $wp_locale->number_format['thousands_sep'] ?? ',';
		if ( 'percent' === $style ) {
			$number *= 100;
		}
		$places = $decimals ?? self::DEFAULT_DECIMAL_PRECISION;
		$text   = number_format( $number, $places, $decimal_point, 'plain' === $style ? '' : $thousands );
		if ( null === $decimals && str_contains( $text, $decimal_point ) ) {
			$text = rtrim( rtrim( $text, '0' ), $decimal_point );
		}
		if ( 'percent' === $style ) {
			return $text . '%';
		}
		return 'currency' === $style ? "{$text} {$currency}" : $text;
	}

	/**
	 * Mirrors `formatDateValue` in `src/components/EditableCell.js`.
	 *
	 * @param string $value     `Y-m-d` date or RFC3339 datetime.
	 * @param string $type      `date` or `datetime`.
	 * @param array  $format    Stored `date_format` config.
	 * @param bool   $time_only Only the time, for the end of a same-day range.
	 */
	private static function format_date( string $value, string $type, array $format, bool $time_only = false ): string {
		$style  = (string) ( $format['style'] ?? 'locale' );
		$hour12 = (bool) ( $format['hour12'] ?? true );
		$locale = match ( $style ) {
			'us'    => 'en_US',
			'eu'    => 'en_GB',
			default => get_locale(),
		};

		// A date-only value is a calendar day, so format it in UTC to keep
		// the day from shifting.
		$is_day    = 'date' === $type && 1 === preg_match( '/^\d{4}-\d{2}-\d{2}$/', $value );
		$show_time = $time_only || ( ! $is_day && (bool) ( $format['time'] ?? 'datetime' === $type ) );
		$timezone  = $is_day ? new DateTimeZone( 'UTC' ) : wp_timezone();
		$timestamp = strtotime( $is_day ? "{$value} 00:00:00 UTC" : $value );
		if ( false === $timestamp ) {
			return $value;
		}

		if ( class_exists( IntlDatePatternGenerator::class ) ) {
			$skeleton = ( $time_only ? '' : 'yyyyMMdd' ) . ( $show_time ? ( $hour12 ? 'hhmm' : 'HHmm' ) : '' );
			$pattern  = ( new IntlDatePatternGenerator( $locale ) )->getBestPattern( $skeleton );
			// Intl in the browser keeps two-digit hours, but the pattern
			// generator shortens them to one.
			$pattern   = false === $pattern ? false : preg_replace( '/(?<![hHkK])([hHkK])(?![hHkK])/', '$1$1', $pattern );
			$formatter = false === $pattern
				? false
				: IntlDateFormatter::create( $locale, IntlDateFormatter::NONE, IntlDateFormatter::NONE, $timezone, null, $pattern );
			if ( $formatter ) {
				$text = $formatter->format( $timestamp );
				if ( false !== $text ) {
					return $text;
				}
			}
		}

		$date_format = match ( $style ) {
			'us'    => 'm/d/Y',
			'eu'    => 'd/m/Y',
			default => (string) get_option( 'date_format', 'Y-m-d' ),
		};
		$time_format = $hour12 ? 'h:i A' : 'H:i';
		if ( $time_only ) {
			return wp_date( $time_format, $timestamp, $timezone );
		}
		return wp_date( $show_time ? "{$date_format}, {$time_format}" : $date_format, $timestamp, $timezone );
	}
}
