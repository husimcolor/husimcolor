import "../../../server/commerce/december-payment-preview-entry";
import { createKakaoOAuthHandler } from "./_handler";

export default createKakaoOAuthHandler("/api/auth/kakao/callback");
