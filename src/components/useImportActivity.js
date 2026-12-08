import { useCallback, useEffect, useState } from '@wordpress/element';

/**
 * The imports started from this screen, newest first, whatever their
 * source. Each is `{ key, title, kind, status, ... }` plus the progress its
 * source reports. `status` starts as `running`, or `queued` while it waits
 * for the ones before it; `job_id` ties it to its entry in the recent
 * imports once the server has one. While one runs or waits, leaving the page
 * asks first: the browser drives the import, so closing the tab stops it.
 *
 * @return {{jobs: Array, track: Function, update: Function}} The imports, a
 *         way to add one, and a way to change one by key.
 */
export default function useImportActivity() {
	const [ jobs, setJobs ] = useState( [] );

	const track = useCallback(
		( key, job ) =>
			setJobs( ( prev ) => [
				{ key, status: 'running', ...job },
				...prev.filter( ( other ) => other.key !== key ),
			] ),
		[]
	);

	const update = useCallback(
		( key, patch ) =>
			setJobs( ( prev ) =>
				prev.map( ( job ) =>
					job.key === key ? { ...job, ...patch } : job
				)
			),
		[]
	);

	const isRunning = jobs.some(
		( job ) => job.status === 'running' || job.status === 'queued'
	);
	useEffect( () => {
		if ( ! isRunning ) {
			return undefined;
		}
		const warn = ( event ) => {
			event.preventDefault();
			event.returnValue = '';
		};
		window.addEventListener( 'beforeunload', warn );
		return () => window.removeEventListener( 'beforeunload', warn );
	}, [ isRunning ] );

	return { jobs, track, update };
}
