
export const ZoweDisabledApiProxy: any = new Proxy({},
    {
        get(_, name): any {
            // todo reject promise for async APIs ?? 
            return undefined;
        },
    });