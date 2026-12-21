import { createServer } from "http";
import { AddressInfo } from "net";
import { Logger } from "@nestjs/common";
import { RetryUtils } from "@multiversx/sdk-nestjs-common";
import { MetricsService } from "@multiversx/sdk-nestjs-monitoring";
import { ApiModuleOptions, ApiService } from "../src/api";

describe('ApiService errors', () => {
  const metricsService = { setExternalCall: jest.fn(), setApiConcurrentRequests: jest.fn() } as unknown as MetricsService;
  const apiService = new ApiService(new ApiModuleOptions({ useKeepAliveAgent: false }), metricsService);
  let closedUrl: string;

  beforeAll(async () => {
    const server = createServer();
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    closedUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await new Promise(resolve => server.close(resolve));
  });

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => { });
  });

  afterEach(() => jest.restoreAllMocks());

  it.each(['get', 'post', 'put', 'patch', 'delete', 'head'] as const)('%s keeps the code of a refused connection, which is transient', async (method) => {
    const error = await (apiService[method] as any)(closedUrl, {}).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: 'ECONNREFUSED', status: undefined });
    expect(RetryUtils.isTransientHttpError(error)).toBe(true);
  });

  it.each(['stalled', 'cut'])('an answer %s after its headers is transient', async (path) => {
    const server = createServer((request, response) => {
      response.writeHead(200, { 'content-length': 1000 });
      response.write('{');
      if (request.url === '/cut') {
        setTimeout(() => response.socket?.end(), 20);
      }
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));

    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`;
    const error = await apiService.get(url, { timeout: 100 }).catch((e: unknown) => e);
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));

    expect(error).toMatchObject({ status: 200, code: 'ERR_BAD_RESPONSE' });
    expect(RetryUtils.isTransientHttpError(error)).toBe(true);
  });
});
