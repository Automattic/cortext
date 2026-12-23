<?php
/**
 * A database in a Notion HTML export, read the way Notion's API gives a
 * data source and its rows.
 *
 * Three files tell about a database, each a part:
 *   - its CSV file holds every row, with values written as Notion shows
 *     them;
 *   - each row with a body has a page of its own, whose header lists the
 *     row's properties with their types (`property-row-select`) and the
 *     colors of its options;
 *   - the database's table, on its own page or on the page it sits in,
 *     shows the columns of its first view, each cell marked with the
 *     property's id (`cell-<id>`), but only the rows that view shows.
 *
 * Types come from the row pages first, then from the table's column icons,
 * then from the values themselves. Ids come from the table when the column
 * shows there, and from the property's name otherwise. A row's id is its
 * page's; a row without a page takes the id a link from another row gives
 * it, or one made up from its title (`Importer::MADE_UP_ID_PREFIX`), which
 * stays the same as long as the title does.
 *
 * Formulas and rollups come with their values only, so they come in as
 * those values.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion\Export;

defined( 'ABSPATH' ) || exit;

use Cortext\Notion\BlockConverter;
use Cortext\Notion\Importer;

final class ExportDatabase {

	/**
	 * Property types as the export names them in `property-row-<type>`,
	 * by the type Notion's API gives.
	 */
	private const TYPES = array(
		'text'              => 'rich_text',
		'person'            => 'people',
		'file'              => 'files',
		'auto_increment_id' => 'unique_id',
		'location'          => 'place',
		'rollup'            => 'formula',
	);

	/**
	 * Types by the icon the database's table shows in a column's header.
	 */
	private const ICONS = array(
		'font'              => 'title',
		'description'       => 'rich_text',
		'hashtag'           => 'number',
		'arrow-circle-down' => 'select',
		'list'              => 'multi_select',
		'burst'             => 'status',
		'calendar'          => 'date',
		'checkmark-square'  => 'checkbox',
		'link'              => 'url',
		'username'          => 'email',
		'phone-call'        => 'phone_number',
		'friends'           => 'people',
		'numero'            => 'unique_id',
		'formula'           => 'formula',
		'search'            => 'formula',
		'arrow-northeast'   => 'relation',
		'clock'             => 'created_time',
		'user-circle'       => 'created_by',
		'paperclip'         => 'files',
	);

	/**
	 * Row pages read for types at most, so a big database starts quickly.
	 */
	private const TYPE_SAMPLE = 100;

	/**
	 * Title key of the page Notion writes for a row without a title.
	 */
	private const UNTITLED = 'untitled';

	/**
	 * Reads pages in the export.
	 *
	 * @var ExportFiles
	 */
	private ExportFiles $files;

	/**
	 * Database id.
	 *
	 * @var string
	 */
	private string $id;

	/**
	 * The database's index entry.
	 *
	 * @var array
	 */
	private array $item;

	/**
	 * The CSV file's lines, once read.
	 *
	 * @var string[][]|null
	 */
	private ?array $lines = null;

	/**
	 * Each property's type, id and option colors, once read.
	 *
	 * @var array|null
	 */
	private ?array $columns = null;

	/**
	 * Each row's id and page file, in CSV order, once matched.
	 *
	 * @var array<int,array{id:string,file:string}>|null
	 */
	private ?array $row_ids = null;

	public function __construct( ExportFiles $files, string $id ) {
		$this->files = $files;
		$this->id    = $id;
		$this->item  = $files->item( $id ) ?? array(
			'title' => '',
			'file'  => '',
			'csv'   => '',
			'in'    => '',
		);
	}

	/**
	 * The data source, with its properties keyed by name.
	 */
	public function data_source(): array {
		$properties = array();
		foreach ( $this->columns() as $name => $column ) {
			$properties[ $name ] = $this->property( (string) $name, $column );
		}

		return array(
			'object'                => 'data_source',
			'id'                    => ExportFiles::data_source_id( $this->id ),
			'title'                 => array( ExportFiles::text( $this->item['title'] ) ),
			'parent'                => array(
				'type'        => 'database_id',
				'database_id' => $this->id,
			),
			'properties'            => $properties,
			// What the import reports as missing from the file.
			'cortext_not_in_export' => array(
				'status_groups' => array_map( 'strval', array_keys( array_filter( $this->columns(), static fn( array $column ): bool => 'status' === $column['type'] ) ) ),
				'rows'          => $this->unlisted_rows(),
			),
		);
	}

	/**
	 * Titles of the pages in the database's folder that its CSV file has no
	 * row for: its row templates, or rows the exported view's filter hides.
	 * The export doesn't tell them apart.
	 *
	 * @return string[]
	 */
	private function unlisted_rows(): array {
		return array_values( array_diff_key( $this->files->rows_of( $this->id ), array_flip( array_column( $this->row_ids(), 'id' ) ) ) );
	}

	/**
	 * Rows, as pages with their properties, in the CSV's order.
	 *
	 * @param int $offset First row.
	 * @param int $limit  Rows at most.
	 * @return array[]
	 */
	public function rows( int $offset, int $limit ): array {
		$lines   = array_slice( $this->lines(), 1 );
		$ids     = $this->row_ids();
		$columns = $this->columns();
		$names   = array_keys( $columns );
		$rows    = array();
		foreach ( array_slice( $lines, $offset, $limit, true ) as $index => $line ) {
			$rows[] = $this->row( $line, $names, $columns, $ids[ $index ] );
		}
		return $rows;
	}

	/**
	 * How many rows there are.
	 */
	public function count(): int {
		return max( 0, count( $this->lines() ) - 1 );
	}

	/**
	 * A row by its id, or null when it isn't one of this database's.
	 *
	 * @param string $id Row id.
	 */
	public function row_by_id( string $id ): ?array {
		foreach ( $this->row_ids() as $index => $row ) {
			if ( $row['id'] === $id ) {
				return $this->rows( $index, 1 )[0] ?? null;
			}
		}
		return null;
	}

	/**
	 * The id of one of the database's properties, as `data_source` gives it.
	 *
	 * @param string $name Property name.
	 */
	public function property_id( string $name ): string {
		return (string) ( $this->columns()[ $name ]['id'] ?? '' );
	}

	/**
	 * The databases this database's rows link to, read from its CSV file
	 * alone.
	 *
	 * @return string[]
	 */
	public function linked_databases(): array {
		$targets = array();
		foreach ( array_slice( $this->lines(), 1 ) as $line ) {
			foreach ( $line as $cell ) {
				foreach ( str_contains( $cell, '(' ) ? CsvValues::links( $cell ) : array() as $link ) {
					$target = $this->files->database_of( $this->item['csv'], $link['path'], $link['id'] );
					if ( '' !== $target && $target !== $this->id ) {
						$targets[ $target ] = true;
					}
				}
			}
		}
		return array_keys( $targets );
	}

	/**
	 * The databases this database's relations point to, by property name.
	 *
	 * @return array<string,string>
	 */
	public function relation_targets(): array {
		$targets = array();
		foreach ( $this->columns() as $name => $column ) {
			if ( 'relation' === $column['type'] && '' !== $column['target'] ) {
				$targets[ (string) $name ] = $column['target'];
			}
		}
		return $targets;
	}

	private function property( string $name, array $column ): array {
		$type     = $column['type'];
		$property = array(
			'id'   => $column['id'],
			'name' => $name,
			'type' => $type,
		);

		switch ( $type ) {
			case 'select':
			case 'multi_select':
			case 'status':
				$options = array();
				foreach ( $column['options'] as $option => $color ) {
					$options[] = array(
						'name'  => (string) $option,
						'color' => $color,
					);
				}
				$property[ $type ] = array( 'options' => $options );
				break;

			case 'number':
				$property['number'] = array( 'format' => CsvValues::number_format( $this->values( $name ) ) );
				break;

			case 'unique_id':
				$first                 = (string) ( array_values( array_filter( $this->values( $name ) ) )[0] ?? '' );
				$property['unique_id'] = array( 'prefix' => preg_match( '/^(.+)-\d+$/', $first, $matches ) ? $matches[1] : null );
				break;

			case 'relation':
				$property['relation'] = $this->relation( $column['target'] );
				break;

			case 'formula':
				// The export has the values a formula or rollup calculated,
				// but not how.
				$property['formula'] = array(
					'expression'  => '',
					'values_only' => true,
				);
				break;

			default:
				$property[ $type ] = array();
		}
		return $property;
	}

	/**
	 * A relation's settings. It's two-way when the database it points to
	 * has a relation pointing back.
	 *
	 * @param string $target Database the relation points to.
	 */
	private function relation( string $target ): array {
		$relation = array(
			'data_source_id'  => '' === $target ? '' : ExportFiles::data_source_id( $target ),
			'type'            => 'single_property',
			'single_property' => array(),
		);
		if ( '' === $target || $target === $this->id ) {
			return $relation;
		}

		$other = $this->files->database( $target );
		$back  = array_keys( $other->relation_targets(), $this->id, true );
		if ( 1 === count( $back ) ) {
			$relation['type']          = 'dual_property';
			$relation['dual_property'] = array(
				'synced_property_name' => (string) $back[0],
				'synced_property_id'   => $other->property_id( (string) $back[0] ),
			);
			unset( $relation['single_property'] );
		}
		return $relation;
	}

	/**
	 * A row as Notion's API gives it.
	 *
	 * @param string[] $line    The row's CSV line.
	 * @param string[] $names   Property names, in the CSV's order.
	 * @param array    $columns Each property's type and options.
	 * @param array    $row     The row's id and page file.
	 */
	private function row( array $line, array $names, array $columns, array $row ): array {
		$properties = array();
		$clocks     = array();
		foreach ( $names as $index => $name ) {
			$text                = (string) ( $line[ $index ] ?? '' );
			$column              = $columns[ $name ];
			$properties[ $name ] = array(
				'id'   => $column['id'],
				'type' => $column['type'],
			) + $this->value( $column, $text );
			if ( in_array( $column['type'], array( 'created_time', 'last_edited_time' ), true ) ) {
				$time = (string) ( CsvValues::date( $text )['start'] ?? '' );
				if ( '' !== $time ) {
					$clocks[ $column['type'] ][] = $time;
				}
			}
		}

		$times = self::row_times( $clocks );

		$identity = '' === $row['file'] ? array(
			'icon'  => null,
			'cover' => null,
		) : $this->files->identity( $row['file'] );

		return array(
			'object'             => 'page',
			'id'                 => $row['id'],
			'created_time'       => $times['created_time'],
			'last_edited_time'   => $times['last_edited_time'],
			'icon'               => $identity['icon'],
			'cover'              => $identity['cover'],
			'parent'             => array(
				'type'           => 'data_source_id',
				'data_source_id' => ExportFiles::data_source_id( $this->id ),
			),
			'properties'         => $properties,
			// The id an earlier export may have given the row, before it
			// had a page or a link to name it.
			'cortext_made_up_id' => $row['made_up'],
		);
	}

	/**
	 * A row's creation and edit times, from its created and edited
	 * properties. Without row pages, both are told apart only by their
	 * clock icon, so with more than one the earliest is when the row was
	 * created and the latest when it was edited.
	 *
	 * @param array<string,string[]> $clocks Times by the type each column
	 *                                       was given.
	 * @return array{created_time:string,last_edited_time:string}
	 */
	private static function row_times( array $clocks ): array {
		$all = array_merge( array(), ...array_values( $clocks ) );
		if ( count( $all ) > 1 ) {
			return array(
				'created_time'     => min( $all ),
				'last_edited_time' => max( $all ),
			);
		}
		return array(
			'created_time'     => (string) ( $clocks['created_time'][0] ?? '' ),
			'last_edited_time' => (string) ( $clocks['last_edited_time'][0] ?? '' ),
		);
	}

	/**
	 * A property's value in a row, in the shape of its type.
	 *
	 * @param array  $column The property's type and options.
	 * @param string $text   Its value as the CSV writes it.
	 */
	private function value( array $column, string $text ): array {
		$type = $column['type'];
		$text = trim( $text );
		switch ( $type ) {
			case 'title':
				return array( 'title' => '' === $text ? array() : array( ExportFiles::text( $text ) ) );

			case 'number':
				return array( 'number' => CsvValues::number( $text ) );

			case 'select':
			case 'status':
				return array( $type => '' === $text ? null : array( 'name' => $text ) );

			case 'multi_select':
				return array(
					'multi_select' => array_map(
						static fn( string $name ): array => array( 'name' => $name ),
						CsvValues::items( $text, array_map( 'strval', array_keys( $column['options'] ) ) )
					),
				);

			case 'date':
				return array( 'date' => CsvValues::date( $text ) );

			case 'created_time':
			case 'last_edited_time':
				return array( $type => (string) ( CsvValues::date( $text )['start'] ?? '' ) );

			case 'checkbox':
				return array( 'checkbox' => 'Yes' === $text );

			case 'url':
			case 'email':
			case 'phone_number':
				return array( $type => '' === $text ? null : $text );

			case 'people':
				return array(
					'people' => array_map(
						static fn( string $name ): array => array(
							'object' => 'user',
							'name'   => $name,
						),
						CsvValues::items( $text )
					),
				);

			case 'created_by':
			case 'last_edited_by':
				return array(
					$type => array(
						'object' => 'user',
						'name'   => $text,
					),
				);

			case 'unique_id':
				return array(
					'unique_id' => preg_match( '/^(?:(.+)-)?(\d+)$/', $text, $matches )
						? array(
							'prefix' => '' === $matches[1] ? null : $matches[1],
							'number' => (int) $matches[2],
						)
						: array( 'number' => null ),
				);

			case 'relation':
				return array(
					'relation' => array_map(
						static fn( array $link ): array => array( 'id' => $link['id'] ),
						CsvValues::links( $text )
					),
					'has_more' => false,
				);

			case 'files':
				$files = array();
				foreach ( CsvValues::items( $text ) as $href ) {
					$file    = $this->files->file( $this->item['csv'], $href );
					$files[] = array( 'name' => rawurldecode( wp_basename( (string) wp_parse_url( $href, PHP_URL_PATH ) ) ) ) + $file;
				}
				return array( 'files' => $files );

			case 'formula':
				return array( 'formula' => self::formula_value( $column['result'], $text ) );
		}

		return array( $type => array( ExportFiles::text( $text ) ) );
	}

	/**
	 * A formula's value, in the shape Notion gives for what it returns.
	 *
	 * @param string $result What the formula returns: `boolean`, `number`,
	 *                       `date` or `string`.
	 * @param string $text   Its value as the CSV writes it.
	 */
	private static function formula_value( string $result, string $text ): array {
		switch ( $result ) {
			case 'boolean':
				return array(
					'type'    => 'boolean',
					'boolean' => 'Yes' === $text,
				);
			case 'number':
				return array(
					'type'   => 'number',
					'number' => CsvValues::number( $text ),
				);
			case 'date':
				return array(
					'type' => 'date',
					'date' => CsvValues::date( $text ),
				);
		}
		return array(
			'type'   => 'string',
			'string' => '' === $text ? null : $text,
		);
	}

	/**
	 * Each property, by name in the CSV's order: its type, id, the colors
	 * of its options, the database a relation points to and what a formula
	 * returns.
	 *
	 * @return array<string,array{type:string,id:string,options:array,target:string,result:string}>
	 */
	private function columns(): array {
		if ( null !== $this->columns ) {
			return $this->columns;
		}

		$names   = $this->lines()[0] ?? array();
		$types   = array();
		$options = array();
		$this->read_row_pages( $names, $types, $options );
		$table = $this->files->database_table( $this->id );
		foreach ( $table['columns'] as $name => $column ) {
			$types[ $name ] ??= self::ICONS[ $column['icon'] ] ?? '';
			foreach ( $column['options'] as $option => $color ) {
				$options[ $name ][ $option ] ??= $color;
			}
		}

		$columns = array();
		foreach ( $names as $index => $name ) {
			$values = $this->values( $name );
			$type   = 0 === $index ? 'title' : ( '' === ( $types[ $name ] ?? '' ) ? CsvValues::infer_type( $values ) : $types[ $name ] );
			if ( 'title' === $type && 0 !== $index ) {
				$type = 'rich_text';
			}
			$id = 0 === $index ? 'title' : (string) ( $table['columns'][ $name ]['id'] ?? '' );

			$column = array(
				'type'    => $type,
				'id'      => '' === $id ? self::made_up_property_id( $name ) : $id,
				'options' => $options[ $name ] ?? array(),
				'target'  => '',
				'result'  => '',
			);
			if ( in_array( $type, array( 'select', 'multi_select', 'status' ), true ) ) {
				// Options no row page showed come from the values, without
				// a color.
				foreach ( $values as $value ) {
					$items = 'multi_select' === $type ? CsvValues::items( $value, array_map( 'strval', array_keys( $column['options'] ) ) ) : array( trim( $value ) );
					foreach ( $items as $item ) {
						if ( '' !== $item ) {
							$column['options'][ $item ] ??= 'default';
						}
					}
				}
			}
			if ( 'relation' === $type ) {
				$column['target'] = $this->relation_target( $values );
			}
			if ( 'formula' === $type ) {
				$column['result'] = array(
					'checkbox' => 'boolean',
					'number'   => 'number',
					'date'     => 'date',
				)[ CsvValues::infer_type( $values ) ] ?? 'string';
			}
			$columns[ $name ] = $column;
		}

		$this->columns = $columns;
		return $columns;
	}

	/**
	 * Reads the types and option colors the row pages show, until every
	 * property has a type or enough pages were read.
	 *
	 * @param string[] $names   Property names.
	 * @param array    $types   Types by property name, added to.
	 * @param array    $options Option colors by property name, added to.
	 */
	private function read_row_pages( array $names, array &$types, array &$options ): void {
		$read = 0;
		foreach ( $this->row_ids() as $row ) {
			if ( '' === $row['file'] ) {
				continue;
			}
			if ( ++$read > self::TYPE_SAMPLE || count( $types ) >= count( $names ) - 1 ) {
				return;
			}
			foreach ( $this->files->row_properties( $row['file'] ) as $name => $property ) {
				$types[ $name ] ??= self::TYPES[ $property['type'] ] ?? $property['type'];
				foreach ( $property['options'] as $option => $color ) {
					$options[ $name ][ $option ] ??= $color;
				}
			}
		}
	}

	/**
	 * The database a relation's links lead to: the one whose folder holds
	 * the linked rows' pages.
	 *
	 * @param string[] $values The relation's values.
	 */
	private function relation_target( array $values ): string {
		foreach ( $values as $value ) {
			foreach ( CsvValues::links( $value ) as $link ) {
				$target = $this->files->database_of( $this->item['csv'], $link['path'], $link['id'] );
				if ( '' !== $target ) {
					return $target;
				}
			}
		}
		return '';
	}

	/**
	 * Each row's id and page file, in CSV order. A row's page is the one
	 * with its title among the database's row pages. Notion shortens long
	 * titles in file names, so a row no page has its title for takes one
	 * whose name starts its title, once every exact match is taken.
	 *
	 * @return array<int,array{id:string,file:string,made_up:string}>
	 */
	private function row_ids(): array {
		if ( null !== $this->row_ids ) {
			return $this->row_ids;
		}

		$pages = array();
		foreach ( $this->files->rows_of( $this->id ) as $id => $title ) {
			$pages[ self::key( $title ) ][] = $id;
		}
		$linked = $this->files->linked_rows( $this->id );

		$lines   = array_slice( $this->lines(), 1 );
		$keys    = array_map( static fn( array $line ): string => self::key( trim( (string) ( $line[0] ?? '' ) ) ), $lines );
		$matched = array();
		foreach ( $keys as $index => $key ) {
			// Notion names the page of a row without a title "Untitled".
			$page_key = '' === $key ? self::UNTITLED : $key;
			if ( array() !== ( $pages[ $page_key ] ?? array() ) ) {
				$matched[ $index ] = $this->take_page( $pages[ $page_key ], $lines[ $index ] );
			}
		}
		$pages = array_filter( $pages );
		foreach ( $keys as $index => $key ) {
			if ( isset( $matched[ $index ] ) || array() === $pages ) {
				continue;
			}
			foreach ( $pages as $name => $candidates ) {
				if ( '' !== (string) $name && str_starts_with( $key, (string) $name ) ) {
					$matched[ $index ] = (string) array_shift( $pages[ $name ] );
					$pages             = array_filter( $pages );
					break;
				}
			}
		}

		$ids     = array();
		$seen    = array();
		$unpaged = array();
		foreach ( $lines as $index => $line ) {
			$title = trim( (string) ( $line[0] ?? '' ) );
			$key   = $keys[ $index ];
			$id    = $matched[ $index ] ?? '';

			$seen[ $key ] = ( $seen[ $key ] ?? 0 ) + 1;
			$occurrence   = $seen[ $key ];
			$file         = '' === $id ? '' : $this->files->item( $id )['file'];
			$made_up      = self::made_up_row_id( $this->id, $title, $occurrence );
			if ( '' === $id ) {
				// Links only name rows without a page, in the order they
				// come.
				$unpaged[ $key ] = ( $unpaged[ $key ] ?? 0 ) + 1;
				$id              = $linked[ $key ][ $unpaged[ $key ] - 1 ] ?? $made_up;
			}
			$ids[] = array(
				'id'      => $id,
				'file'    => $file,
				'made_up' => $made_up,
			);
		}

		$this->row_ids = $ids;
		return $ids;
	}

	/**
	 * Takes the page of a row from the pages with its title. When several
	 * have it, as rows without a title do, the row takes the one whose
	 * header shows the most of its values, and the first one otherwise.
	 *
	 * @param string[] $candidates Ids of the pages with the row's title,
	 *                             without the one taken.
	 * @param string[] $line       The row's CSV line.
	 */
	private function take_page( array &$candidates, array $line ): string {
		$best = 0;
		if ( count( $candidates ) > 1 ) {
			$names = $this->lines()[0] ?? array();
			$score = -1;
			foreach ( $candidates as $index => $id ) {
				$shown = 0;
				foreach ( $this->files->row_properties( (string) $this->files->item( (string) $id )['file'] ) as $name => $property ) {
					$column = array_search( $name, $names, true );
					$value  = false === $column ? '' : trim( (string) preg_replace( '/\s+/', ' ', (string) ( $line[ $column ] ?? '' ) ) );
					if ( '' !== $value && $value === $property['text'] ) {
						++$shown;
					}
				}
				if ( $shown > $score ) {
					$score = $shown;
					$best  = $index;
				}
			}
		}
		$id = (string) $candidates[ $best ];
		array_splice( $candidates, $best, 1 );
		return $id;
	}

	/**
	 * A property's values in every row.
	 *
	 * @param string $name Property name.
	 * @return string[]
	 */
	private function values( string $name ): array {
		$index = array_search( $name, $this->lines()[0] ?? array(), true );
		if ( false === $index ) {
			return array();
		}
		return array_map( static fn( array $line ): string => (string) ( $line[ $index ] ?? '' ), array_slice( $this->lines(), 1 ) );
	}

	private function lines(): array {
		$this->lines ??= '' === $this->item['csv'] ? array() : $this->files->csv( $this->item['csv'] );
		return $this->lines;
	}

	/**
	 * A title as row pages are matched by: lowercase letters and digits.
	 *
	 * @param string $title Title.
	 */
	public static function key( string $title ): string {
		return (string) preg_replace( '/[^\p{L}\p{N}]+/u', '', mb_strtolower( $title ) );
	}

	/**
	 * An id for a row the export names nowhere, the same for the same
	 * title in the same place, so importing the export again finds it.
	 *
	 * @param string $database_id Database id.
	 * @param string $title       Row title.
	 * @param int    $occurrence  Rows with this title so far, this one
	 *                            included.
	 */
	private static function made_up_row_id( string $database_id, string $title, int $occurrence ): string {
		return Importer::MADE_UP_ID_PREFIX . md5( $database_id . "\n" . $title . "\n" . $occurrence );
	}

	private static function made_up_property_id( string $name ): string {
		return 'export-' . substr( md5( $name ), 0, 8 );
	}
}
