declare const __CARACMS_PRODUCTION__: boolean | undefined;

/** True in the build and the built server (the integration's define), false under `astro dev` and in plain Node. */
export function isProductionBuild(): boolean {
	return typeof __CARACMS_PRODUCTION__ === 'boolean' ? __CARACMS_PRODUCTION__ : false;
}
