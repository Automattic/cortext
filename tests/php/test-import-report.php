<?php
/**
 * Tests for Cortext\Import\Report and Cortext\Import\ReportStore.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Import\Report;
use Cortext\Import\ReportStore;
use WorDBless\BaseTestCase;

final class Test_Import_Report extends BaseTestCase {

	public function set_up(): void {
		parent::set_up();
		delete_option( ReportStore::OPTION );
	}

	public function test_losses_add_up_by_reason_kind_and_document(): void {
		$report = new Report();
		$report->add( Report::UNSUPPORTED_BLOCK, 'callout', 7 );
		$report->add( Report::UNSUPPORTED_BLOCK, 'callout', 8, 2 );
		$report->add_counts(
			7,
			array(
				Report::UNSUPPORTED_BLOCK => array( 'to_do' => 3 ),
				Report::LINK_NOT_IMPORTED => array( 'mention' => 1 ),
			)
		);
		$report->add( Report::UNSUPPORTED_PROPERTY, 'relation', 5, 1, 'Projects' );
		$report->add( Report::UNSUPPORTED_PROPERTY, 'rollup', 5, 1, 'Total' );

		$this->assertSame(
			array(
				Report::UNSUPPORTED_BLOCK    => array(
					'count'     => 6,
					'kinds'     => array(
						'callout' => 3,
						'to_do'   => 3,
					),
					'documents' => array(
						7 => array(
							'kinds' => array(
								'callout' => 1,
								'to_do'   => 3,
							),
						),
						8 => array( 'kinds' => array( 'callout' => 2 ) ),
					),
				),
				Report::LINK_NOT_IMPORTED    => array(
					'count'     => 1,
					'kinds'     => array( 'mention' => 1 ),
					'documents' => array( 7 => array( 'kinds' => array( 'mention' => 1 ) ) ),
				),
				Report::UNSUPPORTED_PROPERTY => array(
					'count'     => 2,
					'kinds'     => array(
						'relation' => 1,
						'rollup'   => 1,
					),
					'documents' => array(
						5 => array(
							'kinds'  => array(
								'relation' => 1,
								'rollup'   => 1,
							),
							'labels' => array( 'Projects', 'Total' ),
						),
					),
				),
			),
			$report->to_array()
		);
	}

	public function test_a_saved_report_picks_up_where_it_left_off(): void {
		$first = new Report();
		$first->add( Report::UNREADABLE, 'page', 3 );

		$second = new Report( $first->to_array() );
		$second->add( Report::UNREADABLE, 'page', 4 );

		$this->assertSame( 2, $second->to_array()[ Report::UNREADABLE ]['count'] );
		$this->assertSame( array( 3, 4 ), array_keys( $second->to_array()[ Report::UNREADABLE ]['documents'] ) );
	}

	public function test_documents_are_capped_but_counts_stay_exact(): void {
		$report = new Report();
		for ( $id = 1; $id <= Report::MAX_DOCUMENTS + 5; $id++ ) {
			$report->add( Report::UNSUPPORTED_BLOCK, 'callout', $id );
		}
		$report->add( Report::UNSUPPORTED_BLOCK, 'callout', 1 );

		$entry = $report->to_array()[ Report::UNSUPPORTED_BLOCK ];
		$this->assertSame( Report::MAX_DOCUMENTS + 6, $entry['count'] );
		$this->assertCount( Report::MAX_DOCUMENTS, $entry['documents'] );
		$this->assertSame( 2, $entry['documents'][1]['kinds']['callout'], 'A listed document keeps counting.' );
	}

	public function test_each_document_keeps_why_and_what_it_refers_to(): void {
		$report = new Report();
		$report->add( Report::PROPERTY_NOT_IMPORTED, 'rollup', 5, 1, 'Project count', 'rollup_relation_skipped', 'Project' );
		$report->add( Report::PROPERTY_NOT_IMPORTED, 'relation', 5, 1, 'Project', 'relation_target_not_imported', 'Projects' );
		$report->add( Report::UNREADABLE, 'page', 6, 1, '', Report::CAUSE_NOT_SHARED );
		$report->add( Report::UNREADABLE, 'page', 6, 1, '', Report::CAUSE_NOT_SHARED );

		$saved = $report->to_array();
		$this->assertSame(
			array(
				'kinds'  => array(
					'rollup'   => 1,
					'relation' => 1,
				),
				'labels' => array( 'Project count', 'Project' ),
				'causes' => array(
					array(
						'cause'  => 'rollup_relation_skipped',
						'label'  => 'Project count',
						'detail' => 'Project',
					),
					array(
						'cause'  => 'relation_target_not_imported',
						'label'  => 'Project',
						'detail' => 'Projects',
					),
				),
			),
			$saved[ Report::PROPERTY_NOT_IMPORTED ]['documents'][5]
		);
		$this->assertSame(
			array(
				'kinds'  => array( 'page' => 2 ),
				'causes' => array( array( 'cause' => Report::CAUSE_NOT_SHARED ) ),
			),
			$saved[ Report::UNREADABLE ]['documents'][6],
			'The same cause is kept once, and the count stays exact.'
		);
	}

	public function test_causes_are_capped_like_labels(): void {
		$report = new Report();
		for ( $i = 1; $i <= 25; $i++ ) {
			$report->add( Report::LINK_NOT_IMPORTED, 'mention', 3, 1, '', Report::CAUSE_PAGE_NOT_IMPORTED, "page-{$i}" );
		}

		$document = $report->to_array()[ Report::LINK_NOT_IMPORTED ]['documents'][3];
		$this->assertSame( 25, $document['kinds']['mention'] );
		$this->assertCount( 20, $document['causes'] );
	}

	public function test_a_report_saved_before_causes_reads_the_same(): void {
		$saved  = array(
			Report::UNSUPPORTED_PROPERTY => array(
				'count'     => 1,
				'kinds'     => array( 'rollup' => 1 ),
				'documents' => array(
					5 => array(
						'kinds'  => array( 'rollup' => 1 ),
						'labels' => array( 'Total' ),
					),
				),
			),
		);
		$report = new Report( $saved );
		$this->assertSame( $saved, $report->to_array() );

		$report->add( Report::UNSUPPORTED_PROPERTY, 'rollup', 5, 1, 'Sum', 'rollup_unsupported', 'percent_checked' );
		$document = $report->to_array()[ Report::UNSUPPORTED_PROPERTY ]['documents'][5];
		$this->assertSame( array( 'Total', 'Sum' ), $document['labels'] );
		$this->assertSame( array( 'rollup_unsupported' ), array_column( $document['causes'], 'cause' ), 'Only what came with a cause has one.' );
	}

	public function test_a_preview_lists_what_it_foresees_by_the_sources_id(): void {
		$report = new Report();
		$report->add( Report::VALUES_ONLY, 'formula', 'ds-tasks', 1, 'Estimate', 'values_only' );
		$report->add( Report::VALUES_ONLY, 'formula', 'ds-hidden', 1, 'Total' );

		$this->assertSame(
			array(
				array(
					'reason'    => Report::VALUES_ONLY,
					'count'     => 2,
					'kinds'     => array( 'formula' => 2 ),
					'documents' => array(
						array(
							'title'  => 'Tasks',
							'kinds'  => array( 'formula' => 1 ),
							'labels' => array( 'Estimate' ),
							'causes' => array(
								array(
									'cause'  => 'values_only',
									'label'  => 'Estimate',
									'detail' => '',
								),
							),
						),
					),
				),
			),
			json_decode(
				(string) wp_json_encode(
					Report::for_display(
						$report->to_array(),
						static fn( $id ): ?array => 'ds-tasks' === $id ? array( 'title' => 'Tasks' ) : null
					)
				),
				true
			),
			'One the caller leaves out still counts.'
		);
	}

	public function test_store_keeps_the_newest_imports_first(): void {
		for ( $i = 1; $i <= ReportStore::MAX_IMPORTS + 2; $i++ ) {
			ReportStore::add( $this->import( "job-{$i}" ) );
		}

		$ids = array_column( ReportStore::all(), 'id' );
		$this->assertCount( ReportStore::MAX_IMPORTS, $ids );
		$this->assertSame( 'job-' . ( ReportStore::MAX_IMPORTS + 2 ), $ids[0] );
		$this->assertSame( 'job-3', end( $ids ) );
	}

	public function test_store_replaces_an_import_saved_twice(): void {
		ReportStore::add( $this->import( 'job-1' ) );
		ReportStore::add( $this->import( 'job-2' ) );
		ReportStore::add( $this->import( 'job-1' ) );

		$this->assertSame( array( 'job-1', 'job-2' ), array_column( ReportStore::all(), 'id' ) );
		$this->assertMatchesRegularExpression(
			'/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/',
			ReportStore::all()[0]['finished_at']
		);
	}

	private function import( string $id ): array {
		return array(
			'id'          => $id,
			'source'      => 'notion',
			'document_id' => 1,
			'status'      => 'done',
			'message'     => null,
			'processed'   => 0,
			'skipped'     => array(),
		);
	}
}
