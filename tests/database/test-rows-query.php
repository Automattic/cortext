<?php
/**
 * Runs `GET /cortext/v1/rows` against a real database.
 *
 * The other rows tests use WorDBless, which can't run SQL joins, so they
 * can't tell whether a filter, a sort or a page of rows is right. These do.
 * Cortext reads rows from post meta or from its field-value index, and both
 * have to give the same answer, so every query runs on the two.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\FieldValues\DateTimeValue;
use Cortext\FieldValues\FieldValueIndex;
use Cortext\Fields\OptionGroups;
use Cortext\FieldValues\PersonGuests;
use Cortext\PostType\Document;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitTaxonomy;
use PHPUnit\Framework\TestCase;
use DateTimeZone;
use WP_REST_Request;

final class Test_Rows_Query extends TestCase {

	private const INDEX_OPTION = 'cortext_field_values_index_enabled';

	private static int $collection_id = 0;

	/**
	 * Property keys (`field-<id>`) by name.
	 *
	 * @var array<string,string>
	 */
	private static array $keys = array();

	public static function setUpBeforeClass(): void {
		wp_set_current_user( 1 );
		self::$collection_id = self::create_collection( 'Projects' );
		foreach (
			array(
				'text'     => 'text',
				'number'   => 'number',
				'date'     => 'date',
				'when'     => 'datetime',
				'select'   => 'select',
				'tags'     => 'multiselect',
				'checkbox' => 'checkbox',
			) as $name => $type
		) {
			self::$keys[ $name ] = self::create_property( self::$collection_id, $name, $type );
		}

		self::create_row(
			self::$collection_id,
			'Alpha',
			array(
				'text'     => 'Acme Corp',
				'number'   => '10',
				'date'     => '2026-01-05',
				'when'     => '2026-01-05T10:00:00+00:00',
				'select'   => 'doing',
				'tags'     => array( 'red', 'blue' ),
				'checkbox' => '1',
			)
		);
		self::create_row(
			self::$collection_id,
			'Bravo',
			array(
				'text'   => 'acme labs',
				'number' => '9.5',
				'date'   => '2026-02-10',
				// Stored, but empty.
				'when'   => '',
				'select' => 'done',
				'tags'   => array( 'blue' ),
			)
		);
		self::create_row(
			self::$collection_id,
			'Charlie',
			array(
				'text'     => '100% O\'Brien_x',
				'number'   => '-3',
				'date'     => '2026-01-03/2026-01-08',
				'when'     => '2026-01-04T22:00:00+00:00/2026-01-06T09:00:00+00:00',
				'select'   => 'todo',
				'tags'     => array( 'green' ),
				'checkbox' => '1',
			)
		);
		// Without any meta at all, joins find nothing for it.
		$empty_id = self::create_row( self::$collection_id, 'Delta empty' );
		foreach ( array_keys( (array) get_post_meta( $empty_id ) ) as $meta_key ) {
			delete_post_meta( $empty_id, $meta_key );
		}
		// Belongs to another collection, so no query here should list it.
		self::create_row( self::create_collection( 'Other' ), 'Alpha elsewhere' );

		$result = ( new FieldValueIndex() )->rebuild_collections( array( self::$collection_id ), true );
		self::assertTrue( ( new FieldValueIndex() )->can_read(), (string) wp_json_encode( $result ) );
	}

	protected function tearDown(): void {
		delete_option( self::INDEX_OPTION );
	}

	/**
	 * @dataProvider queries
	 *
	 * @param array    $params   Request params, with property names for keys.
	 * @param string[] $expected Titles, in order.
	 */
	public function test_query_gives_the_same_rows_from_post_meta_and_from_the_index( array $params, array $expected ): void {
		update_option( self::INDEX_OPTION, '0' );
		$this->assertSame( $expected, $this->titles( $params ), 'From post meta.' );

		delete_option( self::INDEX_OPTION );
		$this->assertSame( $expected, $this->titles( $params ), 'From the index.' );
	}

	/**
	 * @return array<string,array{0:array,1:string[]}>
	 */
	public static function queries(): array {
		$filter = static fn( string $field, string $operator, mixed $value = null ): array => array(
			'field'    => $field,
			'operator' => $operator,
			'value'    => $value,
		);
		$where  = static fn( array ...$filters ): array => array( 'filters' => $filters );
		$sort   = static fn( string $field, string $direction ): array => array(
			'sort' => array(
				'field'     => $field,
				'direction' => $direction,
			),
		);
		$then   = static fn( array $first, array ...$more ): array => array(
			'sort' => $first['sort'] + array( 'then' => array_column( $more, 'sort' ) ),
		);

		return array(
			'no filters, oldest first'         => array( array(), array( 'Alpha', 'Bravo', 'Charlie', 'Delta empty' ) ),

			'title is'                         => array( $where( $filter( 'title', 'is', 'Bravo' ) ), array( 'Bravo' ) ),
			'title does not contain'           => array( $where( $filter( 'title', 'notContains', 'a' ) ), array() ),
			'title ends with'                  => array( $where( $filter( 'title', 'endsWith', 'empty' ) ), array( 'Delta empty' ) ),

			'text is, whatever the case'       => array( $where( $filter( 'text', 'is', 'ACME CORP' ) ), array( 'Alpha' ) ),
			'text is not keeps empty rows'     => array( $where( $filter( 'text', 'isNot', 'Acme Corp' ) ), array( 'Bravo', 'Charlie', 'Delta empty' ) ),
			'text contains'                    => array( $where( $filter( 'text', 'contains', 'acme' ) ), array( 'Alpha', 'Bravo' ) ),
			'text without it keeps empty rows' => array( $where( $filter( 'text', 'notContains', 'acme' ) ), array( 'Charlie', 'Delta empty' ) ),
			'text starts with'                 => array( $where( $filter( 'text', 'startsWith', 'Acme' ) ), array( 'Alpha', 'Bravo' ) ),
			'text ends with'                   => array( $where( $filter( 'text', 'endsWith', 'labs' ) ), array( 'Bravo' ) ),
			'a percent sign'                   => array( $where( $filter( 'text', 'contains', '0%' ) ), array( 'Charlie' ) ),
			'a percent sign is not a wildcard' => array( $where( $filter( 'text', 'startsWith', '1%0' ) ), array() ),
			'an underscore'                    => array( $where( $filter( 'text', 'endsWith', '_x' ) ), array( 'Charlie' ) ),
			'an underscore is not a wildcard'  => array( $where( $filter( 'text', 'endsWith', '_abs' ) ), array() ),
			'a quote'                          => array( $where( $filter( 'text', 'contains', "O'Brien" ) ), array( 'Charlie' ) ),
			'text is empty'                    => array( $where( $filter( 'text', 'isEmpty' ) ), array( 'Delta empty' ) ),
			'text is not empty'                => array( $where( $filter( 'text', 'isNotEmpty' ) ), array( 'Alpha', 'Bravo', 'Charlie' ) ),

			'number is'                        => array( $where( $filter( 'number', 'is', 9.5 ) ), array( 'Bravo' ) ),
			'number compares as a number'      => array( $where( $filter( 'number', 'greaterThan', 9 ) ), array( 'Alpha', 'Bravo' ) ),
			'number below zero'                => array( $where( $filter( 'number', 'lessThan', 0 ) ), array( 'Charlie' ) ),
			'number between includes the ends' => array( $where( $filter( 'number', 'between', array( -3, 9.5 ) ) ), array( 'Bravo', 'Charlie' ) ),
			'number is not keeps empty rows'   => array( $where( $filter( 'number', 'isNot', 9.5 ) ), array( 'Alpha', 'Charlie', 'Delta empty' ) ),
			'number is at least'               => array( $where( $filter( 'number', 'greaterThanOrEqual', 9.5 ) ), array( 'Alpha', 'Bravo' ) ),
			'number is at most'                => array( $where( $filter( 'number', 'lessThanOrEqual', 9.5 ) ), array( 'Bravo', 'Charlie' ) ),
			'number is not empty'              => array( $where( $filter( 'number', 'isNotEmpty' ) ), array( 'Alpha', 'Bravo', 'Charlie' ) ),
			'number is empty'                  => array( $where( $filter( 'number', 'isEmpty' ) ), array( 'Delta empty' ) ),

			'a day inside a date range'        => array( $where( $filter( 'date', 'on', '2026-01-05' ) ), array( 'Alpha', 'Charlie' ) ),
			'date before looks at the start'   => array( $where( $filter( 'date', 'before', '2026-01-05' ) ), array( 'Charlie' ) ),
			'date after looks at the start'    => array( $where( $filter( 'date', 'after', '2026-01-03' ) ), array( 'Alpha', 'Bravo' ) ),
			'date on or before'                => array( $where( $filter( 'date', 'beforeInc', '2026-01-05' ) ), array( 'Alpha', 'Charlie' ) ),
			'date on or after'                 => array( $where( $filter( 'date', 'afterInc', '2026-01-05' ) ), array( 'Alpha', 'Bravo' ) ),
			'date is not empty'                => array( $where( $filter( 'date', 'isNotEmpty' ) ), array( 'Alpha', 'Bravo', 'Charlie' ) ),
			'on or before a day, with time'    => array( $where( $filter( 'when', 'beforeInc', '2026-01-05' ) ), array( 'Alpha', 'Charlie' ) ),
			'on or before a moment'            => array( $where( $filter( 'when', 'beforeInc', '2026-01-05T10:00:00Z' ) ), array( 'Alpha', 'Charlie' ) ),
			'on or after a moment'             => array( $where( $filter( 'when', 'afterInc', '2026-01-05T10:00:00Z' ) ), array( 'Alpha' ) ),
			'dates that overlap'               => array( $where( $filter( 'date', 'between', array( '2026-01-07', '2026-02-10' ) ) ), array( 'Bravo', 'Charlie' ) ),
			'a day inside a time range'        => array( $where( $filter( 'when', 'on', '2026-01-05' ) ), array( 'Alpha', 'Charlie' ) ),
			'the day a time range ends'        => array( $where( $filter( 'when', 'on', '2026-01-06' ) ), array( 'Charlie' ) ),
			'time after looks at the start'    => array( $where( $filter( 'when', 'after', '2026-01-04T22:00:00Z' ) ), array( 'Alpha' ) ),
			'time before skips cleared dates'  => array( $where( $filter( 'when', 'before', '2026-01-05T10:00:00Z' ) ), array( 'Charlie' ) ),
			'times that overlap'               => array( $where( $filter( 'when', 'between', array( '2026-01-06T09:00:00Z', '2026-01-07T00:00:00Z' ) ) ), array( 'Charlie' ) ),
			'time is empty, stored or not'     => array( $where( $filter( 'when', 'isEmpty' ) ), array( 'Bravo', 'Delta empty' ) ),

			'select is any'                    => array( $where( $filter( 'select', 'isAny', array( 'todo', 'done' ) ) ), array( 'Bravo', 'Charlie' ) ),
			'select is none keeps empty rows'  => array( $where( $filter( 'select', 'isNone', array( 'todo', 'done' ) ) ), array( 'Alpha', 'Delta empty' ) ),
			'tags contain'                     => array( $where( $filter( 'tags', 'contains', 'blue' ) ), array( 'Alpha', 'Bravo' ) ),
			'tags with two matches list once'  => array( $where( $filter( 'tags', 'isAny', array( 'red', 'blue' ) ) ), array( 'Alpha', 'Bravo' ) ),
			'tags are none of'                 => array( $where( $filter( 'tags', 'isNone', array( 'red', 'green' ) ) ), array( 'Bravo', 'Delta empty' ) ),
			'select is empty'                  => array( $where( $filter( 'select', 'isEmpty' ) ), array( 'Delta empty' ) ),
			'tags are not empty, listed once'  => array( $where( $filter( 'tags', 'isNotEmpty' ) ), array( 'Alpha', 'Bravo', 'Charlie' ) ),
			'checked'                          => array( $where( $filter( 'checkbox', 'isChecked' ) ), array( 'Alpha', 'Charlie' ) ),
			'unchecked includes never set'     => array( $where( $filter( 'checkbox', 'isUnchecked' ) ), array( 'Bravo', 'Delta empty' ) ),

			'two filters'                      => array(
				$where( $filter( 'number', 'greaterThan', 0 ), $filter( 'tags', 'contains', 'red' ) ),
				array( 'Alpha' ),
			),
			'any of a group, one is empty'     => array(
				$where(
					array(
						'relation' => 'OR',
						'filters'  => array( $filter( 'text', 'isEmpty' ), $filter( 'number', 'lessThan', 0 ) ),
					)
				),
				array( 'Charlie', 'Delta empty' ),
			),

			'search looks in text too'         => array( array( 'search' => 'labs' ), array( 'Bravo' ) ),
			'search needs every word'          => array( array( 'search' => 'alpha acme' ), array( 'Alpha' ) ),

			'sort by title, last first'        => array( $sort( 'title', 'desc' ), array( 'Delta empty', 'Charlie', 'Bravo', 'Alpha' ) ),
			'sort by number, empty last'       => array( $sort( 'number', 'asc' ), array( 'Charlie', 'Bravo', 'Alpha', 'Delta empty' ) ),
			'sort by number down, empty last'  => array( $sort( 'number', 'desc' ), array( 'Alpha', 'Bravo', 'Charlie', 'Delta empty' ) ),
			'sort by date'                     => array( $sort( 'date', 'asc' ), array( 'Charlie', 'Alpha', 'Bravo', 'Delta empty' ) ),
			'sort by select, in option order'  => array( $sort( 'select', 'asc' ), array( 'Charlie', 'Alpha', 'Bravo', 'Delta empty' ) ),
			'group first, then sort'           => array(
				array(
					'group' => array(
						'field'     => 'checkbox',
						'direction' => 'desc',
					),
				) + $sort( 'number', 'asc' ),
				array( 'Charlie', 'Alpha', 'Bravo', 'Delta empty' ),
			),
			'a second sort orders the ties'    => array(
				$then( $sort( 'checkbox', 'desc' ), $sort( 'number', 'asc' ) ),
				array( 'Charlie', 'Alpha', 'Bravo', 'Delta empty' ),
			),
			'three sorts, two of them down'    => array(
				$then( $sort( 'checkbox', 'asc' ), $sort( 'select', 'desc' ), $sort( 'title', 'desc' ) ),
				array( 'Bravo', 'Delta empty', 'Alpha', 'Charlie' ),
			),
			'a group, then two sorts'          => array(
				array(
					'group' => array(
						'field'     => 'checkbox',
						'direction' => 'asc',
					),
				) + $then( $sort( 'created_by', 'asc' ), $sort( 'title', 'desc' ) ),
				array( 'Delta empty', 'Bravo', 'Charlie', 'Alpha' ),
			),
		);
	}

	/**
	 * @dataProvider stores
	 *
	 * @param bool $indexed Whether the index answers.
	 */
	public function test_pages_do_not_repeat_or_lose_rows( bool $indexed ): void {
		update_option( self::INDEX_OPTION, $indexed ? '1' : '0' );
		$params = array(
			'per_page' => 3,
			'sort'     => array(
				'field'     => 'number',
				'direction' => 'desc',
			),
		);

		$first  = $this->read( array( 'page' => 1 ) + $params );
		$second = $this->read( array( 'page' => 2 ) + $params );

		$this->assertSame( array( 'Alpha', 'Bravo', 'Charlie' ), $first['titles'] );
		$this->assertSame( array( 'Delta empty' ), $second['titles'] );
		$this->assertSame( array( 4, 2 ), array( $first['total'], $first['totalPages'] ) );
		$this->assertSame( array( 4, 2 ), array( $second['total'], $second['totalPages'] ) );
	}

	/**
	 * @return array<string,array{0:bool}>
	 */
	public static function stores(): array {
		return array(
			'post meta' => array( false ),
			'index'     => array( true ),
		);
	}

	/**
	 * @dataProvider stores
	 *
	 * @param bool $indexed Whether the index answers.
	 */
	public function test_several_sorts_hold_from_page_to_page( bool $indexed ): void {
		$collection_id = self::create_collection( 'Ties' );
		$expected      = array();
		foreach ( array( 'doing', 'done' ) as $select ) {
			foreach ( array( 3, 2, 1 ) as $number ) {
				foreach ( array( 'A', 'B', 'C' ) as $title ) {
					$expected[] = "{$title} {$select} {$number}";
				}
			}
		}
		$rows = $expected;
		mt_srand( 3 );
		shuffle( $rows );
		self::$keys['tied_select'] = self::create_property( $collection_id, 'Status', 'select' );
		self::$keys['tied_number'] = self::create_property( $collection_id, 'Points', 'number' );
		foreach ( $rows as $title ) {
			$parts = explode( ' ', $title );
			self::create_row(
				$collection_id,
				$title,
				array(
					'tied_select' => $parts[1],
					'tied_number' => $parts[2],
				)
			);
		}
		( new FieldValueIndex() )->rebuild_collections( array( $collection_id ), false );
		update_option( self::INDEX_OPTION, $indexed ? '1' : '0' );

		$titles = array();
		foreach ( range( 1, 4 ) as $page ) {
			$titles = array_merge(
				$titles,
				$this->titles(
					array(
						'trait'    => $collection_id,
						'page'     => $page,
						'per_page' => 5,
						'sort'     => array(
							'field'     => 'tied_select',
							'direction' => 'asc',
							'then'      => array(
								array(
									'field'     => 'tied_number',
									'direction' => 'desc',
								),
								array(
									'field'     => 'title',
									'direction' => 'asc',
								),
							),
						),
					)
				)
			);
		}
		$this->assertSame( $expected, $titles );
	}

	public function test_relations_sort_by_the_linked_title(): void {
		$linked_to = self::create_collection( 'Clients' );
		$zebra     = self::create_row( $linked_to, 'Zebra' );
		$aardvark  = self::create_row( $linked_to, 'Aardvark' );

		$tasks              = self::create_collection( 'Tasks' );
		self::$keys['link'] = self::create_property( $tasks, 'link', 'relation' );
		self::create_row( $tasks, 'Not linked' );
		self::create_row( $tasks, 'For Zebra', array( 'link' => (string) $zebra ) );
		self::create_row( $tasks, 'For Aardvark', array( 'link' => (string) $aardvark ) );

		$params = array(
			'trait' => $tasks,
			'sort'  => array(
				'field'     => 'link',
				'direction' => 'asc',
			),
		);
		$this->assertSame( array( 'For Aardvark', 'For Zebra', 'Not linked' ), $this->titles( $params ) );
	}

	private function sorted( int $collection_id, string $field, string $direction = 'asc' ): array {
		return $this->titles(
			array(
				'trait' => $collection_id,
				'sort'  => array(
					'field'     => $field,
					'direction' => $direction,
				),
			)
		);
	}

	public function test_values_the_database_cannot_order_sort_by_what_people_see(): void {
		$collection_id = self::create_collection( 'Shown' );
		foreach (
			array(
				'labels' => 'multiselect',
				'photos' => 'files',
				'crew'   => 'person',
			) as $name => $type
		) {
			self::$keys[ $name ] = self::create_property( $collection_id, $name, $type );
		}
		update_post_meta( (int) substr( self::$keys['labels'], 6 ), 'options', wp_json_encode( array( array( 'value' => 'red' ), array( 'value' => 'blue' ), array( 'value' => 'green' ) ) ) );

		$file = static function ( string $path, string $title, string $status = 'inherit' ): string {
			$id = (int) wp_insert_attachment(
				array(
					'post_title'  => $title,
					'post_status' => $status,
				),
				$path
			);
			return (string) $id;
		};
		$zoe  = (int) wp_insert_user(
			array(
				'user_login'   => uniqid( 'zoe' ),
				'user_pass'    => 'x',
				'display_name' => 'Zoe',
			)
		);
		$rows = array(
			'One'   => self::create_row(
				$collection_id,
				'One',
				array(
					'labels' => array( 'green', 'blue' ),
					'photos' => array( $file( '2026/12/beach.jpg', 'Zebra' ), $file( '2026/12/aaa.jpg', 'aaa' ) ),
					'crew'   => (string) $zoe,
				)
			),
			// The first file is in the trash, so its cell starts with the second.
			'Two'   => self::create_row(
				$collection_id,
				'Two',
				array(
					'labels' => 'green',
					'photos' => array( $file( '2026/12/aardvark.jpg', 'aardvark', 'trash' ), $file( '2025/01/Álamo.jpg', 'Zulu' ) ),
				)
			),
			'Three' => self::create_row( $collection_id, 'Three' ),
			'Four'  => self::create_row(
				$collection_id,
				'Four',
				array(
					'labels' => array( 'green', 'red' ),
					'photos' => $file( '', 'Cabin' ),
					'crew'   => (string) $zoe,
				)
			),
		);
		$guests = PersonGuests::key( (int) substr( self::$keys['crew'], 6 ) );
		add_post_meta( $rows['Two'], $guests, wp_slash( '[{"name":"Mía"}]' ) );
		add_post_meta( $rows['Four'], $guests, wp_slash( '[{"name":"ada"}]' ) );

		$this->assertSame( array( 'Four', 'One', 'Two', 'Three' ), $this->sorted( $collection_id, 'labels' ) );
		$this->assertSame( array( 'Two', 'One', 'Four', 'Three' ), $this->sorted( $collection_id, 'labels', 'desc' ) );
		$this->assertSame( array( 'Two', 'One', 'Four', 'Three' ), $this->sorted( $collection_id, 'photos' ) );
		$this->assertSame( array( 'Four', 'One', 'Two', 'Three' ), $this->sorted( $collection_id, 'photos', 'desc' ) );
		$this->assertSame( array( 'Four', 'Two', 'One', 'Three' ), $this->sorted( $collection_id, 'crew' ) );
		$this->assertSame( array( 'One', 'Two', 'Four', 'Three' ), $this->sorted( $collection_id, 'crew', 'desc' ) );

		// Next to other sorts, and from page to page.
		self::create_row( $collection_id, 'Five', array( 'labels' => 'green' ) );
		$titles = array();
		foreach ( range( 1, 3 ) as $page ) {
			$titles = array_merge(
				$titles,
				$this->titles(
					array(
						'trait'    => $collection_id,
						'page'     => $page,
						'per_page' => 2,
						'sort'     => array(
							'field'     => 'labels',
							'direction' => 'desc',
							'then'      => array(
								array(
									'field'     => 'crew',
									'direction' => 'desc',
								),
							),
						),
					)
				)
			);
		}
		$this->assertSame( array( 'Two', 'Five', 'One', 'Four', 'Three' ), $titles );
	}

	/**
	 * Tasks linked to clients, with rollups that read them.
	 *
	 * @param int $task_owner Owner of the tasks; the clients are the admin's.
	 * @return array{0:int,1:array<string,int>} The tasks, and the clients by name.
	 */
	private static function create_linked_tasks( int $task_owner = 1 ): array {
		$linked_to          = self::create_collection( 'Clients' );
		self::$keys['size'] = self::create_property( $linked_to, 'size', 'number' );
		self::$keys['city'] = self::create_property( $linked_to, 'city', 'text' );
		$clients            = array(
			'Acme' => self::create_row(
				$linked_to,
				'Acme',
				array(
					'size' => '40',
					'city' => 'Bilbao',
				)
			),
			'Bolt' => self::create_row( $linked_to, 'Bolt', array( 'size' => '5' ) ),
			'Gone' => self::create_row( $linked_to, 'Gone', array( 'size' => '90' ) ),
		);
		wp_trash_post( $clients['Gone'] );

		$tasks = self::create_collection( 'Linked tasks' );
		wp_update_post(
			array(
				'ID'          => $tasks,
				'post_author' => $task_owner,
			)
		);
		self::$keys['client'] = self::create_property( $tasks, 'client', 'relation' );
		$relation_id          = (int) substr( self::$keys['client'], 6 );
		update_post_meta( $relation_id, 'related_collection_id', $linked_to );
		foreach (
			array(
				'clients' => array( 'count', '' ),
				'staff'   => array( 'sum', 'size' ),
				'cities'  => array( 'show_original', 'city' ),
			) as $name => list( $aggregator, $target )
		) {
			self::$keys[ $name ] = self::create_property( $tasks, $name, 'rollup' );
			$rollup_id           = (int) substr( self::$keys[ $name ], 6 );
			update_post_meta( $rollup_id, 'rollup_relation_field_id', $relation_id );
			update_post_meta( $rollup_id, 'rollup_aggregator', $aggregator );
			update_post_meta( $rollup_id, 'rollup_target_field_id', '' === $target ? 0 : (int) substr( self::$keys[ $target ], 6 ) );
		}

		self::create_row( $tasks, 'For Acme', array( 'client' => (string) $clients['Acme'] ) );
		self::create_row( $tasks, 'For both', array( 'client' => array( (string) $clients['Acme'], (string) $clients['Bolt'] ) ) );
		self::create_row( $tasks, 'For Gone', array( 'client' => (string) $clients['Gone'] ) );
		self::create_row( $tasks, 'For nobody' );
		return array( $tasks, $clients );
	}

	private function titles_where( int $collection_id, string $field, string $operator, mixed $value = null ): array {
		return $this->titles(
			array(
				'trait'   => $collection_id,
				'filters' => array(
					array(
						'field'    => $field,
						'operator' => $operator,
						'value'    => $value,
					),
				),
			)
		);
	}

	/**
	 * Titles in a view with these filters saved.
	 *
	 * @param int   $collection_id Collection.
	 * @param array $filters       Lists of field, operator and value.
	 * @return string[]
	 */
	private function titles_in_view( int $collection_id, array $filters ): array {
		return $this->titles(
			array(
				'trait' => $collection_id,
				'view'  => array(
					'filters' => array_map(
						static fn( array $filter ): array => array_combine( array( 'field', 'operator', 'value' ), $filter ),
						$filters
					),
				),
			)
		);
	}

	/**
	 * A property can change type after a view filtered by it.
	 *
	 * @dataProvider stores
	 *
	 * @param bool $indexed Whether the index answers.
	 */
	public function test_a_view_runs_the_filters_it_was_saved_with( bool $indexed ): void {
		update_option( self::INDEX_OPTION, $indexed ? '1' : '0' );
		$shows = fn( array ...$filters ): array => $this->titles_in_view( self::$collection_id, $filters );

		// From when a number was a select, and a date and a select were text.
		$this->assertSame( array( 'Alpha', 'Charlie' ), $shows( array( 'number', 'isAny', array( '10', '-3' ) ) ) );
		$this->assertSame( array( 'Alpha', 'Charlie' ), $shows( array( 'date', 'contains', '2026-01' ) ) );
		$this->assertSame( array( 'Alpha', 'Bravo' ), $shows( array( 'select', 'startsWith', 'do' ) ) );
		// Two filters that read the same property as different types.
		$this->assertSame( array( 'Bravo' ), $shows( array( 'select', 'startsWith', 'do' ), array( 'select', 'isAny', array( 'done', 'todo' ) ) ) );
		$this->assertSame( array( 'Alpha' ), $shows( array( 'number', 'isAny', array( '10', '-3' ) ), array( 'number', 'greaterThan', 5 ) ) );
		// Saved without the list, or as something else than checked.
		$this->assertSame( array( 'Alpha' ), $shows( array( 'tags', 'isAny', 'red' ) ) );
		$this->assertSame( array( 'Bravo', 'Delta empty' ), $shows( array( 'checkbox', 'is', 'false' ) ) );
		// A property that's gone asks nothing; an amount means nothing to a
		// date, so no document passes it.
		$this->assertCount( 4, $shows( array( 'field-999999', 'is', 'x' ) ) );
		$this->assertSame( array(), $shows( array( 'date', 'greaterThan', 5 ) ) );
		$this->assertSame( array(), $shows( array( 'number', 'is', 'ten' ) ) );
	}

	public function test_a_view_leaves_out_a_sort_and_a_group_its_properties_no_longer_take(): void {
		$rows = $this->read(
			array(
				'view' => array(
					'sort'    => array(
						'field'     => 'field-999999',
						'direction' => 'asc',
						'then'      => array(
							array(
								'field'     => 'title',
								'direction' => 'desc',
							),
						),
					),
					'groupBy' => array( 'field' => 'field-999999' ),
				),
			)
		);
		$this->assertSame( array( 'Delta empty', 'Charlie', 'Bravo', 'Alpha' ), $rows['titles'] );
	}

	public function test_relations_filter_by_the_documents_the_app_shows(): void {
		list( $tasks, $clients ) = self::create_linked_tasks();
		$acme                    = array( (string) $clients['Acme'] );

		$this->assertSame( array( 'For Acme', 'For both' ), $this->titles_where( $tasks, 'client', 'isAny', $acme ) );
		$this->assertSame( array( 'For Gone', 'For nobody' ), $this->titles_where( $tasks, 'client', 'isNone', $acme ) );
		$this->assertSame( array( 'For Gone', 'For nobody' ), $this->titles_where( $tasks, 'client', 'isEmpty' ) );
		$this->assertSame( array( 'For Acme', 'For both' ), $this->titles_where( $tasks, 'client', 'isNotEmpty' ) );
	}

	public function test_rollups_filter_by_what_they_show(): void {
		list( $tasks ) = self::create_linked_tasks();

		$this->assertSame( array( 'For both' ), $this->titles_where( $tasks, 'clients', 'greaterThan', 1 ) );
		$this->assertSame( array( 'For Gone', 'For nobody' ), $this->titles_where( $tasks, 'staff', 'lessThan', 40 ) );
		$this->assertSame( array( 'For both' ), $this->titles_where( $tasks, 'staff', 'is', 45 ) );
		$this->assertSame( array( 'For Acme', 'For both' ), $this->titles_where( $tasks, 'cities', 'contains', 'bilb' ) );
		$this->assertSame( array( 'For Gone', 'For nobody' ), $this->titles_where( $tasks, 'cities', 'isEmpty' ) );
	}

	public function test_rollups_with_one_value_sort_by_it(): void {
		list( $tasks ) = self::create_linked_tasks();

		$this->assertSame( array( 'For both', 'For Acme' ), array_slice( $this->sorted( $tasks, 'staff', 'desc' ), 0, 2 ) );
		$this->assertSame( array( 'For Acme', 'For both' ), array_slice( $this->sorted( $tasks, 'clients' ), 2 ) );
		$this->assertSame( array( 'For both', 'For Acme' ), array_slice( $this->sorted( $tasks, 'clients', 'desc' ), 0, 2 ) );

		// One that lists what it finds has no order.
		$request = new WP_REST_Request( 'GET', '/cortext/v1/rows' );
		$request->set_query_params(
			array(
				'trait'   => $tasks,
				'context' => 'edit',
				'sort'    => array(
					'field'     => self::$keys['cities'],
					'direction' => 'asc',
				),
			)
		);
		$this->assertSame( 400, rest_do_request( $request )->get_status() );
	}

	public function test_a_sort_tells_nothing_about_a_collection_the_reader_cannot_open(): void {
		$author_id     = (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'author' ),
				'user_pass'  => 'x',
				'role'       => 'author',
			)
		);
		list( $tasks ) = self::create_linked_tasks( $author_id );
		$shown         = array();
		foreach ( array( $author_id, 1 ) as $user_id ) {
			wp_set_current_user( $user_id );
			foreach ( array( 'clients', 'staff' ) as $rollup ) {
				$shown[ $user_id ][] = $this->sorted( $tasks, $rollup ) === $this->sorted( $tasks, $rollup, 'desc' );
			}
		}
		// The same order both ways, as if every rollup were empty.
		$this->assertSame( array( true, true ), $shown[ $author_id ] );
		$this->assertSame( array( false, false ), $shown[1] );
	}

	public function test_filters_tell_nothing_about_a_collection_the_reader_cannot_open(): void {
		$author_id               = (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'author' ),
				'user_pass'  => 'x',
				'role'       => 'author',
			)
		);
		list( $tasks, $clients ) = self::create_linked_tasks( $author_id );
		wp_set_current_user( $author_id );
		try {
			$this->assertCount( 4, $this->titles( array( 'trait' => $tasks ) ) );
			$acme = array( (string) $clients['Acme'] );
			foreach (
				array(
					array( 'client', 'isAny', $acme ),
					array( 'client', 'isNone', $acme ),
					array( 'client', 'isEmpty', null ),
					array( 'client', 'isNotEmpty', null ),
					array( 'clients', 'greaterThan', 0 ),
					array( 'clients', 'lessThan', 1 ),
					array( 'cities', 'contains', 'Bilbao' ),
					array( 'cities', 'isEmpty', null ),
					array( 'cities', 'notContains', 'Bilbao' ),
				) as list( $field, $operator, $value )
			) {
				$this->assertSame( array(), $this->titles_where( $tasks, $field, $operator, $value ), "{$field} {$operator}" );
				$this->assertSame( array(), $this->titles_in_view( $tasks, array( array( $field, $operator, $value ) ) ), "{$field} {$operator} in a view" );
			}
		} finally {
			wp_set_current_user( 1 );
		}
	}

	public function test_people_filter_by_the_reader_and_count_guests(): void {
		$collection_id       = self::create_collection( 'Assigned' );
		self::$keys['owner'] = self::create_property( $collection_id, 'owner', 'person' );
		self::create_row( $collection_id, 'Mine', array( 'owner' => '1' ) );
		self::create_row( $collection_id, 'Theirs', array( 'owner' => '987654' ) );
		$guest_row = self::create_row( $collection_id, 'A guest' );
		add_post_meta( $guest_row, PersonGuests::key( (int) substr( self::$keys['owner'], 6 ) ), wp_slash( '[{"name":"Ada"}]' ) );
		self::create_row( $collection_id, 'Nobody yet' );

		$this->assertSame( array( 'Mine' ), $this->titles_where( $collection_id, 'owner', 'isAny', array( 'me' ) ) );
		$this->assertSame( array( 'Mine', 'Theirs' ), $this->titles_where( $collection_id, 'owner', 'isAny', array( 'me', '987654' ) ) );
		$this->assertSame( array( 'Theirs', 'A guest', 'Nobody yet' ), $this->titles_where( $collection_id, 'owner', 'isNone', array( 'me' ) ) );
		$this->assertSame( array( 'Nobody yet' ), $this->titles_where( $collection_id, 'owner', 'isEmpty' ) );
		$this->assertSame( array( 'Mine', 'Theirs', 'A guest' ), $this->titles_where( $collection_id, 'owner', 'isNotEmpty' ) );
		$this->assertCount( 4, $this->titles_where( $collection_id, 'created_by', 'isAny', array( 'me' ) ) );
		$this->assertCount( 4, $this->titles_where( $collection_id, 'created_at', 'afterInc', 'relative:today' ) );
	}

	/**
	 * What a grouped view shows: its groups in order, with the titles in each.
	 *
	 * @param int   $collection_id Collection.
	 * @param array $group         Grouping.
	 * @return array<string,string[]>
	 */
	private function groups( int $collection_id, array $group ): array {
		$groups = array();
		foreach ( $this->read(
			array(
				'trait' => $collection_id,
				'group' => $group,
				'sort'  => array(
					'field'     => 'title',
					'direction' => 'desc',
				),
			)
		)['rows'] as $row ) {
			$value             = $row['group']['label'] ?? $row['group']['value'];
			$name              = is_array( $value ) ? implode( ' to ', array_map( static fn( mixed $end ): string => (string) ( $end ?? '…' ), $value ) ) : (string) $value;
			$groups[ $name ][] = $row['title']['raw'];
		}
		return $groups;
	}

	public function test_dates_numbers_and_text_gather_in_groups_that_keep_the_sort(): void {
		$collection_id = self::create_collection( 'Gathered' );
		foreach (
			array(
				'day'    => 'date',
				'moment' => 'datetime',
				'price'  => 'number',
			) as $name => $type
		) {
			self::$keys[ $name ] = self::create_property( $collection_id, $name, $type );
		}
		$rows = array(
			'Élan'  => array( '2026-02-03', '2026-02-03T23:30:00+00:00', '-5' ),
			'eagle' => array( '2026-02-28/2026-03-02', '2026-02-28T23:30:00+00:00', '12' ),
			'42'    => array( '2026-03-01', '2026-03-01T00:30:00+00:00', '19.5' ),
			'Bear'  => array( '2025-03-01', '2025-03-01T00:30:00+00:00', '30' ),
			'Ant'   => array( '', '', '' ),
		);
		foreach ( $rows as $title => list( $day, $moment, $price ) ) {
			self::create_row(
				$collection_id,
				(string) $title,
				array(
					'day'    => $day,
					'moment' => $moment,
					'price'  => $price,
				)
			);
		}

		$months = array(
			'2025-03-01' => array( 'Bear' ),
			'2026-02-01' => array( 'Élan', 'eagle' ),
			'2026-03-01' => array( '42' ),
			''           => array( 'Ant' ),
		);
		$group  = array(
			'field'       => 'day',
			'granularity' => 'month',
		);
		$found  = $this->groups( $collection_id, $group );
		$this->assertSame( array_keys( $months ), array_keys( $found ) );
		foreach ( $months as $month => $titles ) {
			$this->assertEqualsCanonicalizing( $titles, $found[ $month ] );
		}
		$this->assertSame(
			array( '2026-01-01', '2025-01-01', '' ),
			array_map(
				'strval',
				array_keys(
					$this->groups(
						$collection_id,
						array(
							'granularity' => 'year',
							'direction'   => 'desc',
						) + $group
					)
				)
			)
		);

		// A date and time counts on the day it is on the site.
		$timezone = get_option( 'timezone_string' );
		update_option( 'timezone_string', 'America/Bogota' );
		$this->assertSame( array( '2025-02-01', '2026-02-01', '' ), array_keys( $this->groups( $collection_id, array( 'field' => 'moment' ) + $group ) ) );
		update_option( 'timezone_string', $timezone );

		$start = get_option( 'start_of_week' );
		update_option( 'start_of_week', 1 );
		$this->assertSame( array( '2025-02-24', '2026-02-02', '2026-02-23', '' ), array_keys( $this->groups( $collection_id, array( 'granularity' => 'week' ) + $group ) ) );
		update_option( 'start_of_week', $start );

		$this->assertSame(
			array(
				'… to 0'   => array( 'Élan' ),
				'10 to 20' => array( 'eagle', '42' ),
				'20 to …'  => array( 'Bear' ),
				''         => array( 'Ant' ),
			),
			$this->groups(
				$collection_id,
				array(
					'field' => 'price',
					'range' => array(
						'start' => '0',
						'end'   => '20',
						'size'  => '10',
					),
				)
			)
		);
		$letters = $this->groups(
			$collection_id,
			array(
				'field'       => 'title',
				'granularity' => 'letter',
			)
		);
		$this->assertSame( array( '#', 'A', 'B', 'E' ), array_keys( $letters ) );
		$this->assertCount( 2, $letters['E'] );
	}

	public function test_dates_gather_by_how_far_they_are_from_today(): void {
		$collection_id     = self::create_collection( 'From today' );
		self::$keys['due'] = self::create_property( $collection_id, 'due', 'date' );
		$today             = current_datetime()->setTime( 12, 0 );
		foreach ( array( -400, -31, -30, -8, -7, -2, -1, 0, 1, 2, 7, 8, 30, 31, 400 ) as $days ) {
			self::create_row( $collection_id, (string) $days, array( 'due' => $today->modify( sprintf( '%+d days', $days ) )->format( 'Y-m-d' ) ) );
		}
		$found = $this->groups(
			$collection_id,
			array(
				'field'       => 'due',
				'granularity' => 'relative',
			)
		);

		$this->assertSame(
			array( array( '-400' ), array( '-31' ), array( '-8', '-30' ), array( '-7', '-2' ), array( '-1' ), array( '0' ), array( '1' ), array( '7', '2' ), array( '8', '30' ), array( '31' ), array( '400' ) ),
			array_map(
				static function ( array $titles ): array {
					rsort( $titles, SORT_STRING );
					return $titles;
				},
				array_values( $found )
			)
		);
		$this->assertSame( array( 'past_30_days', 'past_7_days', 'yesterday', 'today', 'tomorrow', 'next_7_days', 'next_30_days' ), array_slice( array_keys( $found ), 2, 7 ) );
	}

	public function test_a_status_gathers_by_its_groups(): void {
		$collection_id       = self::create_collection( 'By status' );
		self::$keys['state'] = self::create_property( $collection_id, 'state', 'select' );
		$field_id            = (int) substr( self::$keys['state'], 6 );
		update_post_meta(
			$field_id,
			'options',
			wp_json_encode(
				array(
					array(
						'value' => 'idea',
						'group' => 'todo',
					),
					array(
						'value' => 'next',
						'group' => 'todo',
					),
					array(
						'value' => 'shipped',
						'group' => 'done',
					),
				)
			)
		);
		foreach ( array(
			'A' => 'shipped',
			'B' => 'next',
			'C' => 'idea',
			'D' => 'from before',
			'E' => '',
		) as $title => $value ) {
			self::create_row( $collection_id, $title, array( 'state' => $value ) );
		}
		$group = array(
			'field'       => 'state',
			'granularity' => 'group',
		);
		update_post_meta( $field_id, OptionGroups::META_KEY, 1 );
		$this->assertSame(
			array(
				'done' => array( 'A' ),
				'todo' => array( 'D', 'C', 'B' ),
				''     => array( 'E' ),
			),
			$this->groups( $collection_id, $group + array( 'direction' => 'desc' ) )
		);

		// Once it's a plain select again, each option is a group.
		delete_post_meta( $field_id, OptionGroups::META_KEY );
		$this->assertSame(
			array( 'C', 'B', 'A', 'D', 'E' ),
			$this->titles(
				array(
					'trait' => $collection_id,
					'group' => $group,
				)
			)
		);
	}

	public function test_a_document_shows_in_the_group_of_each_value_it_has(): void {
		$collection_id = self::create_collection( 'Several' );
		foreach ( array(
			'tags' => 'multiselect',
			'team' => 'person',
		) as $name => $type ) {
			self::$keys[ $name ] = self::create_property( $collection_id, $name, $type );
		}
		update_post_meta( (int) substr( self::$keys['tags'], 6 ), 'options', wp_json_encode( array( array( 'value' => 'red' ), array( 'value' => 'blue' ) ) ) );
		$both = self::create_row(
			$collection_id,
			'Both',
			array(
				'tags' => array( 'blue', 'red' ),
				'team' => '1',
			)
		);
		self::create_row( $collection_id, 'Only blue', array( 'tags' => 'blue' ) );
		self::create_row( $collection_id, 'Plain' );
		add_post_meta( $both, PersonGuests::key( (int) substr( self::$keys['team'], 6 ) ), wp_slash( '[{"name":"Zoe","email":"zoe@example.com"}]' ) );

		$this->assertSame(
			array(
				'red'  => array( 'Both' ),
				'blue' => array( 'Only blue', 'Both' ),
				''     => array( 'Plain' ),
			),
			$this->groups( $collection_id, array( 'field' => 'tags' ) )
		);
		$this->assertSame( array( get_userdata( 1 )->display_name, 'Zoe', '' ), array_keys( $this->groups( $collection_id, array( 'field' => 'team' ) ) ) );

		// Pages fill with places, and the total counts documents.
		$params = array(
			'trait'    => $collection_id,
			'group'    => array( 'field' => 'tags' ),
			'per_page' => 2,
		);
		$first  = $this->read( $params );
		$second = $this->read( $params + array( 'page' => 2 ) );
		$this->assertSame( array( 'Both', 'Both' ), $first['titles'] );
		$this->assertSame( array( null, 1 ), array( $first['rows'][0]['group']['repeat'] ?? null, $first['rows'][1]['group']['repeat'] ?? null ) );
		$this->assertSame( array( 'Only blue', 'Plain' ), $second['titles'] );
		$this->assertSame( array( 3, 2 ), array( $first['total'], $first['totalPages'] ) );
	}

	public function test_groups_of_related_documents_name_the_ones_the_reader_sees(): void {
		$author_id     = (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'author' ),
				'user_pass'  => 'x',
				'role'       => 'author',
			)
		);
		list( $tasks ) = self::create_linked_tasks( $author_id );
		$group         = array( 'field' => 'client' );

		$this->assertSame(
			array(
				'Acme' => array( 'For both', 'For Acme' ),
				'Bolt' => array( 'For both' ),
				''     => array( 'For nobody', 'For Gone' ),
			),
			$this->groups( $tasks, $group )
		);

		wp_set_current_user( $author_id );
		try {
			$this->assertSame( array( '' => array( 'For nobody', 'For Gone', 'For both', 'For Acme' ) ), $this->groups( $tasks, $group ) );
		} finally {
			wp_set_current_user( 1 );
		}
	}

	public function test_a_cleared_number_is_not_zero(): void {
		$collection_id        = self::create_collection( 'Cleared' );
		self::$keys['amount'] = self::create_property( $collection_id, 'amount', 'number' );
		self::create_row( $collection_id, 'Cleared', array( 'amount' => '' ) );
		self::create_row( $collection_id, 'Zero', array( 'amount' => '0' ) );

		foreach ( array( '0', '1' ) as $with_index ) {
			update_option( self::INDEX_OPTION, $with_index );
			$this->assertSame( array( 'Zero' ), $this->titles_where( $collection_id, 'amount', 'lessThan', 5 ) );
			$this->assertSame( array( 'Zero' ), $this->titles_where( $collection_id, 'amount', 'is', 0 ) );
			$this->assertSame( array( 'Cleared' ), $this->titles_where( $collection_id, 'amount', 'isNot', 0 ) );
		}
	}

	/**
	 * What the endpoint says of each part, with titles for IDs.
	 *
	 * @param array $params Request params.
	 */
	private function read_parts( array $params ): array {
		$request = new WP_REST_Request( 'GET', '/cortext/v1/rows' );
		$request->set_query_params( self::with_keys( $params ) + array( 'context' => 'edit' ) );
		$response = rest_do_request( $request );
		$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
		$data   = json_decode( (string) wp_json_encode( $response->get_data() ), true );
		$titles = array_map( static fn( array $row ): string => $row['title']['raw'], $data['rows'] );
		$by_id  = array_combine( array_column( $data['rows'], 'id' ), $titles );
		return array(
			'positions' => array_combine( $titles, array_column( $data['rows'], 'position' ) ),
			'columns'   => array_map(
				static fn( array $column ): array => array(
					$column['total'],
					array_map( static fn( int $id ): string => $by_id[ $id ], $column['ids'] ),
					array_map( static fn( int $id ): string => $by_id[ $id ], $column['tail'] ),
				),
				array_column( $data['columns'] ?? array(), null, 'key' )
			),
			'days'      => $data['days'] ?? null,
		);
	}

	public function test_a_board_gets_a_part_of_each_column(): void {
		$collection_id = self::create_collection( 'Board' );
		foreach ( array(
			'labels' => 'multiselect',
			'effort' => 'number',
		) as $name => $type ) {
			self::$keys[ $name ] = self::create_property( $collection_id, $name, $type );
		}
		update_post_meta( (int) substr( self::$keys['labels'], 6 ), 'options', wp_json_encode( array( array( 'value' => 'red' ), array( 'value' => 'blue' ) ) ) );
		$ids = array();
		foreach ( array(
			'A' => array( 'red' ),
			'B' => array( 'blue', 'red' ),
			'C' => array( 'red' ),
			'D' => array(),
			'E' => array( 'red' ),
			'F' => array( 'no longer an option' ),
		) as $title => $labels ) {
			$ids[ $title ] = self::create_row(
				$collection_id,
				$title,
				array(
					'labels' => $labels,
					'effort' => (string) ( 10 - count( $ids ) ),
				)
			);
		}
		$ask = fn( array $columns, array $more = array() ): array => $this->read_parts(
			array(
				'trait'   => $collection_id,
				'columns' => array( 'field' => 'labels' ) + $columns,
			) + $more
		);

		$first = $ask( array( 'size' => 2 ) );
		$this->assertSame(
			array(
				'option:red'  => array( 4, array( 'A', 'B' ), array() ),
				'option:blue' => array( 1, array( 'B' ), array() ),
				'none'        => array( 2, array( 'D', 'F' ), array() ),
			),
			$first['columns']
		);
		$this->assertSame(
			array(
				'A' => 0,
				'B' => 1,
				'D' => 3,
				'F' => 5,
			),
			$first['positions']
		);

		// More of one, with its size and a card kept past it.
		$more = $ask(
			array(
				'only' => 'option:red',
				'from' => 1,
				'size' => 1,
				'keep' => array( $ids['E'], $ids['D'] ),
			)
		);
		$this->assertSame( array( 'option:red' => array( 4, array( 'B' ), array( 'E' ) ) ), $more['columns'] );

		// One kept right after the part joins it.
		$next = $ask(
			array(
				'size' => 1,
				'keep' => array( $ids['B'], $ids['E'] ),
			)
		);
		$this->assertSame( array( 4, array( 'A', 'B' ), array( 'E' ) ), $next['columns']['option:red'] );

		$again = $ask(
			array(
				'size'  => 1,
				'sizes' => array(
					array(
						'key'  => 'option:red',
						'size' => 3,
					),
				),
			)
		);
		$this->assertSame( array( 'A', 'B', 'C' ), $again['columns']['option:red'][1] );
		$this->assertSame( array( 'D' ), $again['columns']['none'][1] );

		// Its columns follow the view's sort and filters.
		$sorted = $ask(
			array( 'size' => 1 ),
			array(
				'view' => array(
					'sort'    => array(
						'field'     => 'effort',
						'direction' => 'asc',
					),
					'filters' => array(
						array(
							'field'    => 'effort',
							'operator' => 'greaterThan',
							'value'    => 6,
						),
					),
				),
			)
		);
		$this->assertSame( array( 3, array( 'C' ), array() ), $sorted['columns']['option:red'] );
	}

	public function test_a_board_of_a_status_gets_its_groups(): void {
		$collection_id       = self::create_collection( 'Board by group' );
		self::$keys['phase'] = self::create_property( $collection_id, 'phase', 'select' );
		$field_id            = (int) substr( self::$keys['phase'], 6 );
		$option              = static fn( string $value, string $group ): array => array(
			'value' => $value,
			'group' => $group,
		);
		update_post_meta( $field_id, 'options', wp_json_encode( array( $option( 'idea', 'todo' ), $option( 'next', 'todo' ), $option( 'shipped', 'done' ) ) ) );
		update_post_meta( $field_id, OptionGroups::META_KEY, 1 );
		foreach ( array( 'idea', 'shipped', 'next' ) as $value ) {
			self::create_row( $collection_id, ucfirst( $value ), array( 'phase' => $value ) );
		}

		$this->assertSame(
			array(
				'group:todo' => array( 2, array( 'Idea', 'Next' ), array() ),
				'group:done' => array( 1, array( 'Shipped' ), array() ),
			),
			$this->read_parts(
				array(
					'trait'   => $collection_id,
					'columns' => array(
						'field' => 'phase',
						'by'    => 'group',
					),
				)
			)['columns']
		);
	}

	public function test_a_calendar_gets_the_days_on_screen(): void {
		$collection_id     = self::create_collection( 'Calendar' );
		self::$keys['due'] = self::create_property( $collection_id, 'due', 'date' );
		foreach ( array(
			'Before'  => '2026-11-10',
			'Across'  => '2026-11-20/2026-12-01',
			'On'      => '2026-12-24',
			'After'   => '2027-02-10',
			'Without' => '',
			'Neither' => array(),
		) as $title => $due ) {
			self::create_row( $collection_id, $title, array( 'due' => $due ) );
		}
		$ask = fn( array $days, array $more = array() ): array => $this->read_parts(
			array(
				'trait' => $collection_id,
				'days'  => array( 'field' => 'due' ) + $days,
			) + $more
		);

		$december = $ask(
			array(
				'from' => '2026-11-30',
				'to'   => '2027-01-03',
			)
		);
		$this->assertSame(
			array(
				'Across' => 1,
				'On'     => 2,
			),
			$december['positions']
		);
		$this->assertSame(
			array(
				'undated' => 2,
				'more'    => array(),
			),
			$december['days']
		);

		// Days without any say where the nearest is.
		$january = $ask(
			array(
				'from'    => '2027-01-04',
				'to'      => '2027-01-31',
				'undated' => 1,
			)
		);
		$this->assertSame( array( 'Without' ), array_keys( $january['positions'] ) );
		$this->assertSame(
			array(
				'total'        => 4,
				'day'          => '2027-02-10',
				'is_one_month' => false,
			),
			$january['days']['elsewhere']
		);
		$range = $ask(
			array(
				'from' => '2026-12-02',
				'to'   => '2026-12-05',
			),
			array( 'search' => 'Across' )
		);
		$this->assertSame(
			array(
				'total'        => 1,
				'day'          => '2026-12-01',
				'is_one_month' => true,
			),
			$range['days']['elsewhere']
		);

		$undated = $ask(
			array(
				'list'   => 'none',
				'offset' => 1,
			)
		);
		$this->assertSame( array( 'Neither' ), array_keys( $undated['positions'] ) );
	}

	public function test_a_full_day_brings_its_first_and_lists_the_rest(): void {
		$collection_id     = self::create_collection( 'Full day' );
		self::$keys['due'] = self::create_property( $collection_id, 'due', 'date' );
		for ( $number = 1; $number <= 53; $number++ ) {
			self::create_row( $collection_id, "Row {$number}", array( 'due' => '2026-12-24' ) );
		}
		$ask = fn( array $days ): array => $this->read_parts(
			array(
				'trait' => $collection_id,
				'days'  => array( 'field' => 'due' ) + $days,
			)
		);

		$week = $ask(
			array(
				'from' => '2026-12-21',
				'to'   => '2026-12-27',
			)
		);
		$this->assertCount( 50, $week['positions'] );
		$this->assertSame( array( '2026-12-24' => 3 ), $week['days']['more'] );
		$rest = $ask(
			array(
				'list'   => '2026-12-24',
				'offset' => 50,
			)
		);
		$this->assertSame( array( 'Row 51', 'Row 52', 'Row 53' ), array_keys( $rest['positions'] ) );
	}

	public function test_manual_order_decides_the_list_and_its_neighbours(): void {
		$collection_id = self::create_collection( 'Ordered' );
		$first         = self::create_row( $collection_id, 'First' );
		$second        = self::create_row( $collection_id, 'Second' );
		$third         = self::create_row( $collection_id, 'Third' );
		$fourth        = self::create_row( $collection_id, 'Fourth' );
		$tt_id         = TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id );
		$this->assertSame( array( 'First', 'Second', 'Third', 'Fourth' ), $this->titles( array( 'trait' => $collection_id ) ) );

		// Ties follow the document's ID.
		TraitTaxonomy::set_member_order( $third, $tt_id, 50 );
		TraitTaxonomy::set_member_order( $second, $tt_id, 100 );
		TraitTaxonomy::set_member_order( $first, $tt_id, 100 );
		TraitTaxonomy::set_member_order( $fourth, $tt_id, 100 );

		$this->assertSame( array( 'Third', 'First', 'Second', 'Fourth' ), $this->titles( array( 'trait' => $collection_id ) ) );
		$this->assertSame( 100, TraitTaxonomy::max_member_order( $tt_id, 0 ) );
		$this->assertSame( $second, TraitTaxonomy::adjacent_member_id( $tt_id, $first, true, 0 ) );
		$this->assertSame( $third, TraitTaxonomy::adjacent_member_id( $tt_id, $first, false, 0 ) );
		$this->assertSame( $second, TraitTaxonomy::adjacent_member_id( $tt_id, $third, true, $first ) );
		$this->assertNull( TraitTaxonomy::adjacent_member_id( $tt_id, $fourth, true, 0 ) );
	}

	/**
	 * @dataProvider stores
	 *
	 * @param bool $indexed Whether the index answers.
	 */
	public function test_a_datetime_day_is_the_day_on_the_site( bool $indexed ): void {
		update_option( 'timezone_string', 'America/Argentina/Buenos_Aires' );
		$collection_id      = self::create_collection( 'Meetings' );
		self::$keys['when'] = self::create_property( $collection_id, 'when', 'datetime' );
		// 23:30 on the 5th and 00:30 on the 6th at the site, both the 6th in UTC.
		self::create_row( $collection_id, 'Late on the 5th', array( 'when' => (string) DateTimeValue::normalize( '2026-01-06T02:30:00Z' ) ) );
		self::create_row( $collection_id, 'Early on the 6th', array( 'when' => (string) DateTimeValue::normalize( '2026-01-06T03:30:00Z' ) ) );
		( new FieldValueIndex() )->flush_pending_sync();
		update_option( self::INDEX_OPTION, $indexed ? '1' : '0' );

		$titles = $this->titles(
			array(
				'trait'   => $collection_id,
				'filters' => array(
					array(
						'field'    => 'when',
						'operator' => 'on',
						'value'    => '2026-01-05',
					),
				),
			)
		);
		update_option( 'timezone_string', '' );

		$this->assertSame( array( 'Late on the 5th' ), $titles );
	}

	/**
	 * @dataProvider stores
	 *
	 * @param bool $indexed Whether the index answers.
	 */
	public function test_calculations_cover_the_filtered_rows_and_not_the_page( bool $indexed ): void {
		update_option( self::INDEX_OPTION, $indexed ? '1' : '0' );
		$request = new WP_REST_Request( 'GET', '/cortext/v1/rows' );
		$request->set_query_params(
			array(
				'trait'        => self::$collection_id,
				'context'      => 'edit',
				'per_page'     => 1,
				'filters'      => array(
					array(
						'field'    => self::$keys['number'],
						'operator' => 'greaterThan',
						'value'    => 0,
					),
				),
				'calculations' => array( self::$keys['number'] => 'sum' ),
			)
		);
		$data = rest_do_request( $request )->get_data();

		$this->assertCount( 1, $data['rows'] );
		$this->assertSame( 19.5, $data['calculations'][ self::$keys['number'] ]['value'] );
	}

	/**
	 * @dataProvider stores
	 *
	 * @param bool $indexed Whether the index answers.
	 */
	public function test_sub_items_list_under_their_parent( bool $indexed ): void {
		$collection_id = self::create_collection( 'Outline' );
		$request       = new WP_REST_Request( 'PUT', "/cortext/v1/collections/{$collection_id}/sub-items" );
		$request->set_body_params( array( 'enabled' => true ) );
		$definition = rest_do_request( $request )->get_data()['sub_items'];
		$this->assertSame( $definition, SubItems::definition( $collection_id ) );

		$parent_key   = 'field-' . SubItems::parent_field_id( $collection_id );
		$children_key = 'field-' . SubItems::children_field_id( $collection_id );
		$parent       = self::create_row( $collection_id, 'Parent' );
		self::create_row( $collection_id, 'Alone' );
		foreach ( array( 'First child', 'Second child' ) as $title ) {
			$child = self::create_row( $collection_id, $title );
			add_post_meta( $child, $parent_key, (string) $parent );
			add_post_meta( $parent, $children_key, (string) $child );
		}
		( new FieldValueIndex() )->flush_pending_sync();
		update_option( self::INDEX_OPTION, $indexed ? '1' : '0' );

		$this->assertSame(
			array( 'Parent', 'Alone' ),
			$this->titles(
				array(
					'trait'  => $collection_id,
					'parent' => array( 0 ),
				)
			)
		);
		$this->assertSame(
			array( 'First child', 'Second child' ),
			$this->titles(
				array(
					'trait'  => $collection_id,
					'parent' => array( $parent ),
				)
			)
		);
	}

	public function test_search_puts_the_exact_title_first(): void {
		$collection_id = self::create_collection( 'Searched' );
		self::create_row( $collection_id, 'Plan for May' );
		self::create_row( $collection_id, 'Plan' );

		$this->assertSame(
			array( 'Plan', 'Plan for May' ),
			$this->titles(
				array(
					'trait'  => $collection_id,
					'search' => 'plan',
				)
			)
		);
	}

	public function test_the_index_follows_edits(): void {
		$collection_id       = self::create_collection( 'Edited' );
		self::$keys['score'] = self::create_property( $collection_id, 'score', 'number' );
		$row_id              = self::create_row( $collection_id, 'Changes', array( 'score' => '1' ) );
		$index               = new FieldValueIndex();
		$index->flush_pending_sync();
		$above_five = array(
			'trait'   => $collection_id,
			'filters' => array(
				array(
					'field'    => 'score',
					'operator' => 'greaterThan',
					'value'    => 5,
				),
			),
		);
		$this->assertSame( array(), $this->titles( $above_five ) );

		update_post_meta( $row_id, self::$keys['score'], '7' );
		$index->flush_pending_sync();
		$this->assertSame( array( 'Changes' ), $this->titles( $above_five ) );

		delete_post_meta( $row_id, self::$keys['score'] );
		$index->flush_pending_sync();
		$this->assertSame( array(), $this->titles( $above_five ) );
	}

	public function test_relative_dates_follow_the_sites_day(): void {
		$collection_id        = self::create_collection( 'Days' );
		self::$keys['day']    = self::create_property( $collection_id, 'day', 'date' );
		self::$keys['moment'] = self::create_property( $collection_id, 'moment', 'datetime' );
		$midnight             = current_datetime()->setTime( 0, 0 );
		foreach (
			array(
				'Yesterday' => '-1 second',
				'Today'     => '+0 seconds',
				'Tonight'   => '+1 day -1 second',
				'Tomorrow'  => '+1 day',
				'Next week' => '+7 days',
			) as $title => $offset
		) {
			$moment = $midnight->modify( $offset );
			self::create_row(
				$collection_id,
				$title,
				array(
					'day'    => $moment->format( 'Y-m-d' ),
					'moment' => $moment->setTimezone( new DateTimeZone( 'UTC' ) )->format( DATE_RFC3339 ),
				)
			);
		}
		( new FieldValueIndex() )->rebuild_collections( array( $collection_id ), true );

		foreach ( array( '0', '1' ) as $with_index ) {
			update_option( self::INDEX_OPTION, $with_index );
			foreach ( array( 'day', 'moment' ) as $field ) {
				$titles = fn( string $operator, string $value ): array => $this->titles(
					array(
						'trait'   => $collection_id,
						'filters' => array(
							array(
								'field'    => $field,
								'operator' => $operator,
								'value'    => "relative:{$value}",
							),
						),
					)
				);
				$this->assertSame( array( 'Today', 'Tonight' ), $titles( 'on', 'today' ), $field );
				$this->assertSame( array( 'Yesterday' ), $titles( 'before', 'today' ), $field );
				$this->assertSame( array( 'Tomorrow', 'Next week' ), $titles( 'after', 'today' ), $field );
				$this->assertSame( array( 'Today', 'Tonight', 'Tomorrow', 'Next week' ), $titles( 'on', 'next_7_days' ), $field );
				$this->assertSame( array( 'Yesterday', 'Today', 'Tonight' ), $titles( 'on', 'past_1_days' ), $field );
			}
		}
	}

	public function test_the_index_answers_the_queries_it_supports(): void {
		$tables = array();
		$spy    = static function ( string $sql ) use ( &$tables ): string {
			if ( str_contains( $sql, 'cortext_field_values' ) && str_starts_with( ltrim( $sql ), 'SELECT' ) ) {
				$tables[] = $sql;
			}
			return $sql;
		};
		$params = array(
			'filters' => array(
				array(
					'field'    => 'number',
					'operator' => 'greaterThan',
					'value'    => 9,
				),
			),
		);

		add_filter( 'query', $spy );
		update_option( self::INDEX_OPTION, '0' );
		$this->titles( $params );
		$without_index = count( $tables );
		delete_option( self::INDEX_OPTION );
		$this->titles( $params );
		remove_filter( 'query', $spy );

		$this->assertSame( 0, $without_index );
		$this->assertGreaterThan( 0, count( $tables ) );
	}

	/**
	 * @param array $params Request params, with property names for keys.
	 * @return string[]
	 */
	private function titles( array $params ): array {
		return $this->read( $params )['titles'];
	}

	/**
	 * @param array $params Request params, with property names for keys.
	 * @return array{titles:string[],rows:array,total:int,totalPages:int}
	 */
	private function read( array $params ): array {
		$request = new WP_REST_Request( 'GET', '/cortext/v1/rows' );
		$params  = self::with_keys( $params ) + array(
			'trait'   => self::$collection_id,
			'context' => 'edit',
		);
		$request->set_query_params( $params );
		$response = rest_do_request( $request );
		$data     = $response->get_data();
		$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $data ) );

		return array(
			'titles'     => array_map( static fn( array $row ): string => $row['title']['raw'], $data['rows'] ),
			'rows'       => $data['rows'],
			'total'      => $data['total'],
			'totalPages' => $data['totalPages'],
		);
	}

	/**
	 * Swaps property names for their keys, which only exist once the
	 * collection does.
	 *
	 * @param array $params Request params.
	 */
	private static function with_keys( array $params ): array {
		foreach ( $params as $name => $value ) {
			if ( is_array( $value ) ) {
				$params[ $name ] = self::with_keys( $value );
			} elseif ( 'field' === $name ) {
				$params[ $name ] = self::$keys[ $value ] ?? $value;
			}
		}
		return $params;
	}

	private static function create_collection( string $title ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
			)
		);
		self::create_property( $id, 'Notes', 'text' );
		return $id;
	}

	private static function create_property( int $collection_id, string $title, string $type ): string {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => 'crtxt_field',
				'post_status' => 'private',
				'post_title'  => $title,
				'post_parent' => $collection_id,
				'meta_input'  => array( 'type' => $type ),
			)
		);
		if ( 'select' === $type ) {
			$options = array_map(
				static fn( string $value ): array => array(
					'value' => $value,
					'label' => ucfirst( $value ),
				),
				array( 'todo', 'doing', 'done' )
			);
			update_post_meta( $field_id, 'options', wp_json_encode( $options ) );
		}
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		return "field-{$field_id}";
	}

	/**
	 * @param int                           $collection_id Collection it belongs to.
	 * @param string                        $title         Title.
	 * @param array<string,string|string[]> $values       Values by property name.
	 */
	private static function create_row( int $collection_id, string $title, array $values = array() ): int {
		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
			)
		);
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY );
		foreach ( $values as $name => $value ) {
			foreach ( (array) $value as $single ) {
				add_post_meta( $row_id, self::$keys[ $name ], wp_slash( $single ) );
			}
		}
		return $row_id;
	}
}
